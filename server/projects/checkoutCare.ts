import type { Database } from 'bun:sqlite'
import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

import {
  FULL_COMMIT_SHA,
  HOST_CALLER,
  LIMITS,
  SERVICE_CALLER_HEADER,
  SERVICE_PASS_HEADER,
  checkoutRemoveResult,
  checkoutsKeeperSchema,
  inSubtree,
  nodeAt,
  spaceIdsSchema,
  type ActivityItem,
  type CheckoutRemoveParams,
  type CheckoutRemoveResult,
  type MadeCheckout,
  type ServiceProvider,
  type SpaceNode,
  type TrackerRow,
} from 'kehikot-module-protocol'
import { mintServerPass } from 'kehikot-module-protocol/serve'
import { z } from 'zod'

import { CARE_COUNTS, CARE_DEFAULT, CARE_SAYS, careCountOf, quietDays, type CareFolder, type CheckoutCare } from '../../src/shared/checkoutCare.ts'
import { mergedWorktrees, spaceWorktrees, type CheckoutFacts, type SpaceWorktree } from '../../src/shared/checkouts.ts'
import { changeOn, clearWorktrees, keptLines, removedCount, type ClearDeps, type Cleared } from './finishWorktrees.ts'
import { keyOf } from '../../src/shared/spaces.ts'
import { FINISHED_CHOICES, FINISHED_LINE, finishedLineId, SPACES_INBOX_MODULE } from '../../src/shared/spaceLifecycle.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import type { Project } from './projects.ts'
import type { HOST_LISTS } from '../../src/shared/hostIds.ts'
import type { CheckoutRow } from './spaceCheckoutRows.ts'
import type { SpaceChange } from './spaceChanges.ts'
import { spaceTree } from './spaces.ts'

/**
 * Finishing a space, and caring for the worktree folders this host made (`src/shared/checkoutCare.ts` has the
 * words and the pure rules).
 *
 * ## Who removes
 *
 * Finishing a space needs none of its worktrees left, at any depth under it (issue #611). Every finish — the
 * person's Finish, an agent's `finish_space` (`finishBy`), Finish on a quiet line — first removes the ones that are
 * safe through `clearWorktrees` (`finishWorktrees.ts`, the one place this host removes a worktree) and is refused,
 * with each one left said, while any holds work. Spaces finished before that rule are swept the same way only on a
 * press: `tidy_worktrees`, or the Inbox offer the person accepts (`offerTidy`); never on a timer. A worktree whose
 * pull request is merged and that no conversation is in goes when the tracker reading that says so lands (`clearMerged`).
 *
 * Any other folder goes only through the ONE module that provides `checkouts.keeper` (protocol 2.127.0), asked as
 * this host's own (`vouchHost`) and only on the person's press: Remove on the Inbox line of quiet work, or clearing
 * a folder Kehikot stopped using (`unusedFolders.ts`). With no keeper, nothing is removed, and that is said.
 *
 * ## What is kept here
 *
 * In `frame.sqlite`, machine-level beside `space_checkouts`: which spaces are finished (`space_finished`, which
 * follows a space's moves and goes with its removal), when the person last said Keep to a quiet folder
 * (`checkout_quiet`), and the two numbers (`settings`, `checkout-care`).
 */

export function ensureCheckoutCare(db: Database): void {
  db.exec(`
    create table if not exists settings (key text primary key, value text not null);
    -- The spaces the person finished: folded away in the picker until they reopen one (checkoutCare.ts).
    create table if not exists space_finished (
      project text    not null,
      space   text    not null,
      at      integer not null,
      primary key (project, space)
    );
    -- When the person last said Keep to the quiet line of a space's worktree.
    create table if not exists checkout_quiet (
      project    text    not null,
      space      text    not null,
      repository text    not null,
      kept_at    integer not null,
      primary key (project, space, repository)
    );
  `)
  /* Which agent's conversation finished a space (finish_space), and whether its Inbox line still stands: null for the person's own Finish. */
  const columns = new Set(db.query<{ name: string }, []>("select name from pragma_table_info('space_finished')").all().map((one) => one.name))
  if (!columns.has('finisher')) db.exec('alter table space_finished add column finisher text')
  if (!columns.has('said')) db.exec('alter table space_finished add column said integer not null default 0')
}

/* ---- the person's numbers ---- */

const CARE_KEY = 'checkout-care'

export function readCare(db: Database): CheckoutCare {
  const care = { ...CARE_DEFAULT }
  try {
    const row = db.query<{ value: string }, [string]>('select value from settings where key = ?').get(CARE_KEY)
    const kept = (row ? JSON.parse(row.value) : null) as Record<string, unknown> | null
    for (const which of CARE_COUNTS) care[which] = careCountOf(which, kept?.[which]) ?? care[which]
  } catch {
    /* Not readable: the defaults. */
  }
  return care
}

export function writeCare(db: Database, change: Partial<CheckoutCare>): void {
  db.transaction(() => {
    db.query('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value').run(CARE_KEY, JSON.stringify({ ...readCare(db), ...change }))
  })()
}

/* ---- finished spaces ---- */

export class FinishedSpaces {
  constructor(private readonly db: Database, private readonly clock: () => number = Date.now) {
    ensureCheckoutCare(db)
  }

  of(project: string): Set<string> {
    return new Set(this.db.query<{ space: string }, [string]>('select space from space_finished where project = ?').all(project).map((one) => one.space))
  }

  has(project: string, space: readonly string[]): boolean {
    return this.db.query<{ n: number }, [string, string]>('select count(*) as n from space_finished where project = ? and space = ?').get(project, keyOf(space))!.n > 0
  }

  /** `by`: the agent's conversation that finished it (`finish_space`), whose Inbox line then stands until answered; absent for the person's press. */
  finish(project: string, space: readonly string[], by?: string): void {
    this.db
      .query('insert into space_finished (project, space, at, finisher, said) values (?, ?, ?, ?, ?) on conflict do nothing')
      .run(project, keyOf(space), this.clock(), by ?? null, by ? 1 : 0)
  }

  /** The spaces an agent finished whose line still stands: what the Inbox says, each with Reopen. */
  said(project: string): { rid: number; space: string; who: string; at: number }[] {
    return this.db
      .query<{ rid: number; space: string; who: string; at: number }, [string]>('select rowid as rid, space, finisher as who, at from space_finished where project = ? and finisher is not null and said = 1 order by at')
      .all(project)
  }

  /** One finished space by its row, or null. */
  row(project: string, row: number): { space: string; who: string | null } | null {
    return this.db.query<{ space: string; who: string | null }, [string, number]>('select space, finisher as who from space_finished where project = ? and rowid = ?').get(project, row) ?? null
  }

  /** Its line is answered: it leaves the Inbox, and the space stays finished. */
  unsay(project: string, row: number): void {
    this.db.query('update space_finished set said = 0 where project = ? and rowid = ?').run(project, row)
  }

  reopen(project: string, space: readonly string[]): void {
    this.db.query('delete from space_finished where project = ? and space = ?').run(project, keyOf(space))
  }

  /** A space's edit, followed: removed goes with it, moved moves with it (and what is under it). */
  follow(project: string, change: SpaceChange): void {
    const within = (space: string, above: string): boolean => space === above || space.startsWith(`${above}/`)
    this.db.transaction(() => {
      const rows = [...this.of(project)]
      const drop = this.db.query('delete from space_finished where project = ? and space = ?')
      if ('removed' in change) {
        for (const space of rows) if (within(space, keyOf(change.removed))) drop.run(project, space)
        return
      }
      const from = keyOf(change.moved.from)
      const to = keyOf(change.moved.to)
      for (const space of rows) if (within(space, to)) drop.run(project, space)
      for (const space of rows) if (within(space, from)) this.db.query('update space_finished set space = ? where project = ? and space = ?').run(to + space.slice(from.length), project, space)
    })()
  }
}

/* ---- what a folder last saw ---- */

/** When work last happened in a worktree, ms: its index and HEAD's reflog in the repository; 0 when neither can be read. */
export function activeAt(folder: string): number {
  let gitDir: string | null = null
  try {
    const said = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(folder, '.git'), 'utf8'))?.[1]?.trim()
    gitDir = said ? (isAbsolute(said) ? said : resolve(folder, said)) : null
  } catch {
    return 0
  }
  if (!gitDir) return 0
  const mtime = (path: string): number => {
    try {
      return statSync(path).mtimeMs
    } catch {
      return 0
    }
  }
  return Math.max(mtime(join(gitDir, 'index')), mtime(join(gitDir, 'logs', 'HEAD')), mtime(join(gitDir, 'HEAD')))
}

const isThere = (folder: string): boolean => {
  try {
    return statSync(folder).isDirectory()
  } catch {
    return false
  }
}

/* ---- the change on a branch, as the tracker reading holds it (`finishWorktrees.ts`, which judges by it too) ---- */

export { changeOn }

/** One row as `checkouts.list` says it (protocol 2.127.0). */
export function madeOf(row: CheckoutRow & { space: string }, tree: readonly SpaceNode[], main: string, held: readonly TrackerRow[], finished: boolean): MadeCheckout {
  const ids = row.space.split('/')
  const names = ids.map((_one, at) => nodeAt(tree, ids.slice(0, at + 1))?.name || ids[at]!)
  const change = changeOn(held, row.branch)
  const head = change?.detail?.headSha ?? null
  return {
    space: ids,
    spaceName: names.join(' › '),
    repository: row.repository,
    folder: row.folder,
    branch: row.branch,
    main,
    head: head !== null && FULL_COMMIT_SHA.test(head) ? head : null,
    merged: change ? change.state === 'merged' : null,
    base: change?.baseBranch ?? null,
    change: change?.ref ?? null,
    madeAt: row.at,
    finished,
  }
}

/* ---- the keeper ---- */

export interface KeeperDeps {
  providers(service: string, root: string | null): ServiceProvider[]
  originOf(module: string): Promise<string | null>
  fetch?: typeof fetch
}

/** How long a keeper is given: a removal runs git, and may wait on a big folder. */
const KEEPER_MS = 120_000

/** Ask the one keeper to remove a folder, as this host. Never removes anything itself. */
export async function askKeeper(deps: KeeperDeps, root: string | null, params: CheckoutRemoveParams): Promise<CheckoutRemoveResult> {
  const keepers = deps.providers('checkouts.keeper', root)
  const found = keepers.map((one) => ({ one, descriptor: checkoutsKeeperSchema.safeParse(one.descriptor) })).find(({ descriptor }) => descriptor.success)
  if (!found?.descriptor.success) return { outcome: 'kept', why: CARE_SAYS.noKeeper, branchDeleted: false, bytes: null }
  const origin = await deps.originOf(found.one.module).catch(() => null)
  if (!origin) return { outcome: 'kept', why: CARE_SAYS.keeperSilent(found.one.name), branchDeleted: false, bytes: null }
  const control = new AbortController()
  const timer = setTimeout(() => control.abort(), KEEPER_MS)
  try {
    const response = await (deps.fetch ?? fetch)(`${new URL(origin).origin}${found.descriptor.data.remove}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', [SERVICE_CALLER_HEADER]: HOST_CALLER, [SERVICE_PASS_HEADER]: mintServerPass() },
      body: JSON.stringify(params),
      redirect: 'error',
      signal: control.signal,
    })
    const read = response.ok ? checkoutRemoveResult.safeParse(await response.json().catch(() => null)) : null
    return read?.success ? read.data : { outcome: 'kept', why: CARE_SAYS.keeperSilent(found.one.name), branchDeleted: false, bytes: null }
  } catch {
    return { outcome: 'kept', why: CARE_SAYS.keeperSilent(found.one.name), branchDeleted: false, bytes: null }
  } finally {
    clearTimeout(timer)
  }
}

/* ---- the desk ---- */

/** The host's own Inbox list the quiet lines are in. */
export const QUIET_MODULE: (typeof HOST_LISTS)[number] = 'kehikko.worktrees'
export const QUIET_BY = 'Kehikot'
const QUIET_ID = /^quiet:(\d+)$/
/** The one-time offer to sweep finished spaces' worktrees, and what the sweep did (`tidy`). */
export const TIDY_OFFER = 'tidy:offer'
export const TIDY_RESULT = 'tidy:result'
export const TIDY_CHOICES = { remove: 'Remove the merged ones', later: 'Not now' } as const

/** How long a finish waits for the modules to say which conversations work where (`worktreesOf`): one another space's conversation works in is kept. */
export const FINISH_SESSIONS_MS = 5_000
/** Why every worktree is kept when the modules did not say which conversations work where. */
export const SESSIONS_UNREAD = 'couldn’t tell whether a conversation is working in it (the modules did not answer); try again in a moment'

const count = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`

export interface CareDeps {
  db: Database
  finished: FinishedSpaces
  rows: { of(project: string): CheckoutRow[]; get(project: string, space: readonly string[], repository: string): CheckoutRow | null }
  projectById(id: number): Project | null
  projects(): Project[]
  /** The repository's main checkout for a row, by its key. */
  mainOf(root: string, repository: string): Promise<string | null>
  trackers: { rowsHeld(root: string): readonly TrackerRow[] }
  /** A project's checkouts now (`checkoutDesk.factsOf`), what finishing reads a space's worktrees from; null where it has no repository. */
  worktreesOf(project: Project): Promise<CheckoutFacts | null>
  /** The git a finish removes worktrees with, for a project's folder (`finishWorktrees.ts`). */
  clearing(root: string): ClearDeps
  keeper: KeeperDeps
  /** Make a space's worktree again (`SpaceCheckouts.spaceCheckout`): what Reopen does. */
  remake(project: number, space: readonly string[], repository: string): Promise<{ ok: true; folder: string } | { ok: false; why: string }>
  inbox: {
    report(project: number, module: string, by: string, items: ActivityItem[], options: { origin: 'host' }): { rev: number }
  }
  changed(project: number, rev: number): void
  /** Tell the page that what is finished changed. */
  news(project: number): void
  clock?: () => number
  log?(line: string): void
}

export const CARE_ROUTES = {
  finished: { method: 'GET', path: '/host/spaces/finished' },
  finish: { method: 'POST', path: '/host/spaces/finish', pageOnly: true },
  reopen: { method: 'POST', path: '/host/spaces/reopen', pageOnly: true },
} as const satisfies RouteTable

const asked = z.object({ project: z.number().int().positive(), space: spaceIdsSchema }).strict()

type Said = { ok: true; said: string[] } | { ok: false; why: string }
type Row = CheckoutRow & { space: string }
type Known = Project & { uid: string }

const known = (project: Project | null): project is Known => Boolean(project?.uid) && !project!.missing
const NO_PROJECT = 'That project’s folder is not there.'

/** "Auth › Login": a space's path by the names the person gave. */
function namesOf(tree: readonly SpaceNode[], ids: readonly string[]): string {
  return ids.map((_one, at) => nodeAt(tree, ids.slice(0, at + 1))?.name || ids[at]!).join(' › ')
}

/** What became of one removal, in words. */
function removalSaid(row: Row, done: CheckoutRemoveResult): string {
  if (done.outcome === 'removed') return `${row.folder} was removed${done.branchDeleted ? `, and its local branch ${row.branch}` : ''}.`
  if (done.outcome === 'gone') return `${row.folder} was not there.`
  return `${row.folder} was kept: ${done.why}`
}

/** The one Inbox line of a quiet folder. */
function quietItem(row: Row, days: number, name: string): ActivityItem {
  const label = CARE_SAYS.quiet(name, days)
  return {
    id: `quiet:${row.id}`,
    state: 'attention',
    priority: 'normal',
    label,
    detail: CARE_SAYS.quietDetail,
    question: { text: label, choices: [CARE_SAYS.choices.keep, CARE_SAYS.choices.finish, CARE_SAYS.choices.remove], to: { module: QUIET_MODULE, session: `quiet:${row.id}` } },
  } as ActivityItem
}

export class CheckoutCareDesk {
  readonly route: Desk['route']
  readonly #clock: () => number

  constructor(private readonly deps: CareDeps) {
    this.#clock = deps.clock ?? Date.now
    this.route = routes(CARE_ROUTES, {
      finished: async (_request, url) => {
        const project = Number(url.searchParams.get('project') ?? '')
        if (!Number.isInteger(project) || project <= 0) return json({ error: 'Which project: ?project=<id>.' }, 400)
        return json({ finished: this.finishedOf(project) })
      },
      finish: (request) => this.#pressed(request, 'Finish', (project, space) => this.finish(project, space)),
      reopen: (request) => this.#pressed(request, 'Reopen', (project, space) => this.reopen(project, space)),
    }).route
  }

  async #pressed(request: Request, what: string, act: (project: number, space: string[]) => Promise<Said>): Promise<Response> {
    const got = asked.safeParse(await request.json().catch(() => null))
    if (!got.success) return json({ error: `${what} names one project and one of its spaces.` }, 400)
    const done = await act(got.data.project, got.data.space)
    return done.ok ? json(done) : json({ error: done.why }, 409)
  }

  /** The rows of a project whose space is there: all, or one space's, and with `under` those under it too. */
  #rowsOf(project: Known, space: readonly string[] | null, under = false): Row[] {
    const tree = spaceTree(project.path)
    const key = space ? keyOf(space) : null
    const inside = (row: Row): boolean => key === null || row.space === key || (under && row.space.startsWith(`${key}/`))
    return this.deps.rows
      .of(project.uid)
      .filter((row): row is Row => row.space !== null && nodeAt(tree, row.space.split('/')) !== null)
      .filter(inside)
  }

  /** `checkouts.list` (protocol 2.127.0): every worktree made for a space of the project at `root`. */
  async list(root: string): Promise<MadeCheckout[]> {
    const project = this.deps.projects().find((one) => one.path === root) ?? null
    if (!known(project)) return []
    const tree = spaceTree(project.path)
    const held = this.deps.trackers.rowsHeld(project.path)
    const finished = this.deps.finished.of(project.uid)
    const out: MadeCheckout[] = []
    for (const row of this.#rowsOf(project, null)) {
      const main = await this.deps.mainOf(project.path, row.repository)
      if (main) out.push(madeOf(row, tree, main, held, finished.has(row.space)))
    }
    return out
  }

  /** Ask the keeper to remove one row's folder, the folder only: Remove on a quiet line. A finish goes through `clearWorktrees`. */
  async #removeRow(project: Project, row: Row, why: 'remove'): Promise<string> {
    if (!isThere(row.folder)) return `${row.folder} is not there.`
    const main = await this.deps.mainOf(project.path, row.repository)
    if (!main) return `The repository of ${row.folder} is not there, so it was left as it is.`
    const done = await askKeeper(this.deps.keeper, project.path, { why, folder: row.folder, project: project.path, branch: row.branch, main })
    this.deps.log?.(`kehikko: asked to remove ${row.folder} (${why}): ${done.outcome}${done.why ? ` — ${done.why}` : ''}`)
    return removalSaid(row, done)
  }

  /**
   * The worktrees of the spaces named and every space under them (`spaceWorktrees`), each removed when safe
   * (`clearWorktrees`). `unread`: git did not list a repository's worktrees, so what is left is not known.
   */
  async #clear(project: Known, spaces: readonly (readonly string[])[]): Promise<{ cleared: Awaited<ReturnType<typeof clearWorktrees>>; unread: string[] }> {
    const facts = await this.deps.worktreesOf(project)
    if (!facts) return { cleared: [], unread: [] }
    const unread = facts.repositories.filter((one) => one.worktrees === null).map((one) => one.name)
    const seen = new Map<string, SpaceWorktree>()
    for (const space of spaces) for (const one of spaceWorktrees(facts, space)) seen.set(one.folder, one)
    /* Fails closed: with no word on who works where, a clean, merged worktree may still have a session in it. Nothing goes. */
    const cleared = facts.sessionsUnread
      ? [...seen.values()].map((one) => ({ folder: one.folder, branch: one.branch, outcome: 'kept' as const, why: 'busy' as const, said: SESSIONS_UNREAD }))
      : await clearWorktrees([...seen.values()], this.deps.clearing(project.path))
    for (const one of cleared) this.deps.log?.(`kehikko: worktree ${one.folder} ${one.outcome === 'removed' ? 'removed' : `kept: ${one.said}`}`)
    return { cleared, unread }
  }

  readonly #clearingMerged = new Set<number>()

  /**
   * As soon as a tracker reading lands: every worktree of the project whose branch's pull request is merged and that no
   * live conversation works in (`mergedWorktrees`), removed with its local branch when `clearWorktrees` finds it safe.
   * Not on a timer and with no press: the reading landing is the news that work merged. A space whose worktree went
   * gets a fresh one from `my_worktree` the next time it changes files. One run per project at a time.
   */
  async clearMerged(projectId: number): Promise<Cleared[]> {
    const project = this.deps.projectById(projectId)
    if (!known(project) || this.#clearingMerged.has(project.id)) return []
    this.#clearingMerged.add(project.id)
    try {
      const facts = await this.deps.worktreesOf(project).catch(() => null)
      const merged = facts ? mergedWorktrees(facts) : []
      if (!merged.length) return []
      const cleared = await clearWorktrees(merged, this.deps.clearing(project.path))
      for (const one of cleared) this.deps.log?.(`kehikko: merged worktree ${one.folder} ${one.outcome === 'removed' ? 'removed' : `kept: ${one.said}`}`)
      if (removedCount(cleared)) this.sweepProject(project)
      return cleared
    } finally {
      this.#clearingMerged.delete(project.id)
    }
  }

  /** Clear a space's worktrees before it is finished: said removed, or the refusal with each one left. */
  async #clearToFinish(project: Known, space: readonly string[]): Promise<Said> {
    const name = namesOf(spaceTree(project.path), space)
    const { cleared, unread } = await this.#clear(project, [space])
    const removed = removedCount(cleared)
    const removedSaid = removed ? [`${count(removed, 'worktree')} whose work was merged ${removed === 1 ? 'was' : 'were'} removed.`] : []
    const left = keptLines(cleared)
    if (unread.length) return { ok: false, why: `git did not list the worktrees of ${unread.join(', ')}, so whether ${name} has any left is not known. Try again in a moment.${removedSaid.length ? ` ${removedSaid[0]}` : ''}` }
    if (!left.length) return { ok: true, said: removedSaid }
    return {
      ok: false,
      why:
        `${name} still has ${count(left.length, 'worktree')} holding work, and a space is finished only with none left: ${left.join('; ')}. `
        + `Commit and merge that work (or remove a worktree that is not wanted), then finish again.${removedSaid.length ? ` ${removedSaid[0]}` : ''}`,
    }
  }

  /** Finish on a space, the person's: its worktrees (and those under it) cleared, then folded away. */
  async finish(projectId: number, space: readonly string[]): Promise<Said> {
    const project = this.deps.projectById(projectId)
    if (!known(project)) return { ok: false, why: NO_PROJECT }
    if (!nodeAt(spaceTree(project.path), space)) return { ok: false, why: 'There is no such space in this project.' }
    const cleared = await this.#clearToFinish(project, space)
    if (!cleared.ok) return cleared
    this.deps.finished.finish(project.uid, space)
    this.deps.news(projectId)
    this.sweepProject(project)
    return cleared
  }

  /**
   * `finish_space`, an agent's: the same rule as the person's Finish — its worktrees cleared or the finish refused —
   * then the same fold, said in the space's Inbox with Reopen and in the log.
   */
  async finishBy(projectId: number, space: readonly string[], by: string): Promise<Said> {
    const project = this.deps.projectById(projectId)
    if (!known(project)) return { ok: false, why: NO_PROJECT }
    const tree = spaceTree(project.path)
    if (!nodeAt(tree, space)) return { ok: false, why: `There is no space ${space.join('/')} in this project.` }
    if (this.deps.finished.has(project.uid, space)) return { ok: false, why: `${namesOf(tree, space)} is already finished.` }
    const cleared = await this.#clearToFinish(project, space)
    if (!cleared.ok) return cleared
    this.deps.finished.finish(project.uid, space, by)
    this.deps.news(projectId)
    this.deps.log?.(`kehikko: ${by} finished the space ${namesOf(tree, space)} in ${project.name}`)
    this.sayFinished(project)
    return cleared
  }

  /* ---- spaces finished before the rule: swept only on a press ---- */

  readonly #tidyItems = new Map<number, ActivityItem[]>()

  /**
   * `tidy_worktrees`, and the person's Remove on the offer: the worktrees of the finished spaces in `within` (and under
   * them), each removed when safe, the rest kept and said. The result is a line in the Inbox and the words returned.
   */
  async tidy(projectId: number, within: readonly string[]): Promise<Said> {
    const project = this.deps.projectById(projectId)
    if (!known(project)) return { ok: false, why: NO_PROJECT }
    const tree = spaceTree(project.path)
    const finished = [...this.deps.finished.of(project.uid)].map((key) => key.split('/')).filter((ids) => nodeAt(tree, ids) && inSubtree(within, ids))
    const { cleared, unread } = finished.length ? await this.#clear(project, finished) : { cleared: [], unread: [] }
    const removed = removedCount(cleared)
    const left = keptLines(cleared)
    const said = [
      `${count(removed, 'worktree')} of finished spaces ${removed === 1 ? 'was' : 'were'} removed.`,
      ...(left.length ? [`${count(left.length, 'worktree')} ${left.length === 1 ? 'was' : 'were'} kept: ${left.join('; ')}.`] : []),
      ...(unread.length ? [`git did not list the worktrees of ${unread.join(', ')}; ask again later.`] : []),
    ]
    this.#tidyItems.set(project.id, [
      {
        id: TIDY_RESULT,
        state: 'done',
        priority: 'low',
        label: `Finished spaces’ worktrees: ${removed} removed, ${left.length} kept`.slice(0, LIMITS.ACTIVITY_LABEL),
        detail: said.join(' ').slice(0, 2_000),
      } as ActivityItem,
    ])
    this.sweepProject(project)
    return { ok: true, said }
  }

  /** Answered once: the offer is not made again in that project (`settings`). */
  #offerKey = (uid: string): string => `tidy-offer:${uid}`

  /**
   * The one-time offer, on start: where finished spaces still have worktrees, one Inbox line asks the person whether to
   * remove the merged ones. Counting reads git's list only; nothing is removed until they press.
   */
  async offerTidy(project: Project): Promise<void> {
    if (!known(project)) return
    if (this.deps.db.query<{ n: number }, [string]>('select count(*) as n from settings where key = ?').get(this.#offerKey(project.uid))!.n) return
    const tree = spaceTree(project.path)
    const finished = [...this.deps.finished.of(project.uid)].map((key) => key.split('/')).filter((ids) => nodeAt(tree, ids))
    if (!finished.length) return
    const facts = await this.deps.worktreesOf(project).catch(() => null)
    if (!facts) return
    const folders = new Set(finished.flatMap((space) => spaceWorktrees(facts, space).map((one) => one.folder)))
    if (!folders.size) return
    const label = `${count(folders.size, 'worktree')} of finished spaces ${folders.size === 1 ? 'is' : 'are'} still on the disk`
    this.#tidyItems.set(project.id, [
      {
        id: TIDY_OFFER,
        state: 'attention',
        priority: 'normal',
        label,
        detail: 'Kehikot removes those with nothing uncommitted and every commit merged, with their local branches; any holding work stays, each said with why.',
        question: { text: label, choices: [TIDY_CHOICES.remove, TIDY_CHOICES.later], to: { module: QUIET_MODULE, session: TIDY_OFFER } },
      } as ActivityItem,
    ])
    this.sweepProject(project)
  }

  /** Offer on start, for every project, a few seconds apart from nothing else: reads only. */
  async offerTidyAll(): Promise<void> {
    for (const project of this.deps.projects()) await this.offerTidy(project).catch(() => {})
  }

  async #answeredTidy(project: Known, text: string): Promise<string | null> {
    if (text !== TIDY_CHOICES.remove && text !== TIDY_CHOICES.later) return null
    this.deps.db.query('insert into settings (key, value) values (?, ?) on conflict (key) do nothing').run(this.#offerKey(project.uid), String(this.#clock()))
    this.#tidyItems.delete(project.id)
    if (text === TIDY_CHOICES.later) return ''
    const done = await this.tidy(project.id, [])
    return done.ok ? done.said.join(' ') : done.why
  }

  /** The host's own Inbox list of the spaces an agent finished: one line each, in its space, with Reopen. */
  sayFinished(project: Project): void {
    if (!known(project)) return
    const tree = spaceTree(project.path)
    const items = this.deps.finished.said(project.uid).flatMap((one) => {
      const ids = one.space.split('/')
      if (!nodeAt(tree, ids)) return []
      const name = namesOf(tree, ids)
      const label = `${one.who} finished ${name}`.slice(0, LIMITS.ACTIVITY_LABEL)
      return [
        {
          id: finishedLineId(one.rid),
          state: 'attention',
          priority: 'low',
          label,
          since: one.at,
          place: { epic: ids[0]!, space: ids },
          detail: 'It is folded under Finished in the space picker. Reopen puts it back.',
          question: { text: label, choices: [FINISHED_CHOICES.reopen, FINISHED_CHOICES.keep], to: { module: SPACES_INBOX_MODULE, session: finishedLineId(one.rid) } },
        } as ActivityItem,
      ]
    })
    const out = this.deps.inbox.report(project.id, SPACES_INBOX_MODULE, QUIET_BY, items, { origin: 'host' })
    this.deps.changed(project.id, out.rev)
  }

  /** The person's press on a finished line: Reopen, or Keep it finished. Never an agent's: the Inbox's answers are the page's. */
  async answerFinished(projectId: number, id: string, text: string): Promise<{ ok: true; said: string } | { ok: false; why: string }> {
    const project = this.deps.projectById(projectId)
    const which = FINISHED_LINE.exec(id)
    if (!known(project) || !which) return { ok: false, why: 'That line is not one Kehikot keeps.' }
    const row = this.deps.finished.row(project.uid, Number(which[1]))
    if (!row) {
      this.sayFinished(project)
      return { ok: true, said: '' }
    }
    if (text === FINISHED_CHOICES.keep) {
      this.deps.finished.unsay(project.uid, Number(which[1]))
      this.sayFinished(project)
      return { ok: true, said: '' }
    }
    if (text !== FINISHED_CHOICES.reopen) return { ok: false, why: `Press “${FINISHED_CHOICES.reopen}” or “${FINISHED_CHOICES.keep}”.` }
    const done = await this.reopen(projectId, row.space.split('/'))
    return done.ok ? { ok: true, said: done.said.join(' ') } : done
  }

  /** Reopen: back in the tree, and its folders made again from their branches (or the base). */
  async reopen(projectId: number, space: readonly string[]): Promise<Said> {
    const project = this.deps.projectById(projectId)
    if (!known(project)) return { ok: false, why: NO_PROJECT }
    const line = this.deps.finished.said(project.uid).some((one) => one.space === keyOf(space))
    this.deps.finished.reopen(project.uid, space)
    if (line) this.sayFinished(project)
    this.deps.news(projectId)
    const said: string[] = []
    for (const row of this.#rowsOf(project, space).filter((one) => !isThere(one.folder))) {
      const made = await this.deps.remake(projectId, space, row.repository)
      said.push(made.ok ? `${made.folder} was made again.` : made.why)
    }
    return { ok: true, said }
  }

  /* ---- quiet work: one Inbox line each ---- */

  #keptAt(uid: string, row: Row): number {
    return this.deps.db.query<{ kept_at: number }, [string, string, string]>('select kept_at from checkout_quiet where project = ? and space = ? and repository = ?').get(uid, row.space, row.repository)?.kept_at ?? 0
  }

  /** Whether one folder is a quiet one to ask about: there, not finished, not merged, and quiet long enough. Its days, or null. */
  #quietDays(project: Known, row: Row, finished: ReadonlySet<string>, held: readonly TrackerRow[], limit: number): number | null {
    if (finished.has(row.space) || !isThere(row.folder)) return null
    if (changeOn(held, row.branch)?.state === 'merged') return null
    const days = quietDays(Math.max(activeAt(row.folder), this.#keptAt(project.uid, row), row.at), this.#clock())
    if (days < limit) return null
    return days
  }

  sweepProject(project: Project): void {
    if (!known(project)) return
    const limit = readCare(this.deps.db).quietDays
    const finished = this.deps.finished.of(project.uid)
    const held = this.deps.trackers.rowsHeld(project.path)
    const tree = spaceTree(project.path)
    const items = this.#rowsOf(project, null).flatMap((row) => {
      const days = this.#quietDays(project, row, finished, held, limit)
      return days === null ? [] : [quietItem(row, days, namesOf(tree, row.space.split('/')))]
    })
    items.push(...(this.#tidyItems.get(project.id) ?? []))
    const out = this.deps.inbox.report(project.id, QUIET_MODULE, QUIET_BY, items, { origin: 'host' })
    this.deps.changed(project.id, out.rev)
  }

  /** Look at every project's folders again: on start, and every few hours. */
  sweep(): void {
    for (const project of this.deps.projects()) {
      try {
        this.sweepProject(project)
      } catch (error) {
        this.deps.log?.(`kehikko: the quiet worktrees of ${project.path} could not be read: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /** The person's press on a quiet line: Keep, Finish or Remove folder. Never an agent's: the Inbox's answers are the page's. */
  async answer(projectId: number, id: string, text: string): Promise<{ ok: true; said: string } | { ok: false; why: string }> {
    const project = this.deps.projectById(projectId)
    if (known(project) && id === TIDY_OFFER) {
      const said = await this.#answeredTidy(project, text)
      if (said === null) return { ok: false, why: `Press “${TIDY_CHOICES.remove}” or “${TIDY_CHOICES.later}”.` }
      this.sweepProject(project)
      return { ok: true, said }
    }
    const which = QUIET_ID.exec(id)
    if (!known(project) || !which) return { ok: false, why: 'That line is not one Kehikot keeps.' }
    const row = this.deps.rows.of(project.uid).find((one) => one.id === Number(which[1]))
    const said = row?.space ? await this.#answered(project, { ...row, space: row.space }, text) : ''
    if (said === null) return { ok: false, why: `Press “${CARE_SAYS.choices.keep}”, “${CARE_SAYS.choices.finish}” or “${CARE_SAYS.choices.remove}”.` }
    this.sweepProject(project)
    return { ok: true, said }
  }

  async #answered(project: Known, row: Row, text: string): Promise<string | null> {
    if (text === CARE_SAYS.choices.keep) {
      this.deps.db
        .query('insert into checkout_quiet (project, space, repository, kept_at) values (?, ?, ?, ?) on conflict (project, space, repository) do update set kept_at = excluded.kept_at')
        .run(project.uid, row.space, row.repository, this.#clock())
      return ''
    }
    if (text === CARE_SAYS.choices.finish) {
      const done = await this.finish(project.id, row.space.split('/'))
      return done.ok ? done.said.join(' ') : done.why
    }
    if (text === CARE_SAYS.choices.remove) return this.#removeRow(project, row, 'remove')
    return null
  }

  /** What the space picker reads: the finished spaces of a project, by key. */
  finishedOf(projectId: number): string[] {
    const project = this.deps.projectById(projectId)
    return project?.uid ? [...this.deps.finished.of(project.uid)] : []
  }

  /** The folders of a project Kehikot made that are there and not finished: what the limit counts. */
  crowd(project: Known): CareFolder[] {
    const finished = this.deps.finished.of(project.uid)
    const held = this.deps.trackers.rowsHeld(project.path)
    const tree = spaceTree(project.path)
    return this.#rowsOf(project, null)
      .filter((row) => !finished.has(row.space) && isThere(row.folder))
      .map((row) => {
        const change = changeOn(held, row.branch)
        return { space: row.space.split('/'), name: namesOf(tree, row.space.split('/')), merged: change ? change.state === 'merged' : null, activeAt: activeAt(row.folder) }
      })
  }
}

export const checkoutCareDesk = (deps: CareDeps): CheckoutCareDesk => new CheckoutCareDesk(deps)
