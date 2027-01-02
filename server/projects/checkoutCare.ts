import type { Database } from 'bun:sqlite'

import {
  LIMITS, inSubtree, nodeAt, spaceIdsSchema, type ActivityItem, type CheckoutRemoveResult, type MadeCheckout, type SpaceNode, type TrackerRow,
} from 'kehikot-module-protocol'
import { z } from 'zod'

import { CARE_SAYS, quietDays, type CareFolder } from '../../src/shared/checkoutCare.ts'
import { finishedWorktrees, plain, spaceWorktrees, underFinished, type CheckoutFacts, type SpaceWorktree } from '../../src/shared/checkouts.ts'
import { changeOn, clearWorktrees, keptLines, removedCount, type Cleared, type ClearDeps } from './finishWorktrees.ts'
import { keyOf } from '../../src/shared/spaces.ts'
import { FINISHED_CHOICES, FINISHED_LINE, finishedLineId, SPACES_INBOX_MODULE } from '../../src/shared/spaceLifecycle.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import type { Project } from './projects.ts'
import type { HOST_LISTS } from '../../src/shared/hostIds.ts'
import type { CheckoutRow } from './spaceCheckoutRows.ts'
import { spaceTree } from './spaces.ts'
import { readCare, FinishedSpaces, activeAt, isThere, madeOf, type KeeperDeps, askKeeper } from './finishedSpaces.ts'
export { ensureCheckoutCare, readCare, writeCare, FinishedSpaces, activeAt, madeOf, type KeeperDeps, askKeeper } from './finishedSpaces.ts'

/* ---- the change on a branch, as the tracker reading holds it (`finishWorktrees.ts`, which judges by it too) ---- */

export { changeOn }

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
  automaticClearing?(root: string): ClearDeps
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
    return this.#withCleanupLock(projectId, async () => {
      const project = this.deps.projectById(projectId)
      if (!known(project)) return { ok: false, why: NO_PROJECT }
      if (!nodeAt(spaceTree(project.path), space)) return { ok: false, why: 'There is no such space in this project.' }
      const cleared = await this.#clearToFinish(project, space)
      if (!cleared.ok) return cleared
      this.deps.finished.finish(project.uid, space)
      this.deps.news(projectId)
      this.sweepProject(project)
      return cleared
    })
  }

  /**
   * `finish_space`, an agent's: the same rule as the person's Finish — its worktrees cleared or the finish refused —
   * then the same fold, said in the space's Inbox with Reopen and in the log.
   */
  async finishBy(projectId: number, space: readonly string[], by: string): Promise<Said> {
    return this.#withCleanupLock(projectId, async () => {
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
    })
  }

  /* ---- spaces finished before the rule: swept only on a press ---- */

  readonly #tidyItems = new Map<number, ActivityItem[]>()

  /**
   * `tidy_worktrees`, and the person's Remove on the offer: the worktrees of the finished spaces in `within` (and under
   * them), each removed when safe, the rest kept and said. The result is a line in the Inbox and the words returned.
   */
  async tidy(projectId: number, within: readonly string[]): Promise<Said> {
    return this.#withCleanupLock(projectId, async () => {
      const project = this.deps.projectById(projectId)
      if (!known(project)) return { ok: false, why: NO_PROJECT }
      const tree = spaceTree(project.path)
      const finished = [...this.deps.finished.of(project.uid)].map((key) => key.split('/')).filter((ids) => nodeAt(tree, ids) && inSubtree(within, ids))
      const { cleared, unread } = finished.length ? await this.#clear(project, finished) : { cleared: [], unread: [] }
      return { ok: true, said: this.#sayTidy(project, cleared, unread) }
    })
  }

  #sayTidy(project: Known, cleared: readonly Cleared[], unread: readonly string[]): string[] {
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
    return said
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
    const reopening = (this.#reopening.get(projectId) ?? 0) + 1
    this.#reopening.set(projectId, reopening)
    try {
      return await this.#withCleanupLock(projectId, async () => {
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
      })
    } finally {
      const remaining = this.#reopening.get(projectId)! - 1
      if (remaining) this.#reopening.set(projectId, remaining)
      else this.#reopening.delete(projectId)
    }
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
  scheduleMaintenance(): void {
    /* The quiet folders, looked at on start and every six hours. */
    setTimeout(() => this.sweep(), 60_000).unref?.()
    // kehikot-polling: allow stats the worktree folders this host made, every six hours: no network, no program
    setInterval(() => this.sweep(), 6 * 60 * 60_000).unref?.()
    /* Once on start: where finished spaces still have worktrees, the Inbox offers to remove the merged ones. Removes nothing itself. */
    setTimeout(() => void this.offerTidyAll(), 90_000).unref?.()
  }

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

  readonly #reopening = new Map<number, number>()
  readonly #cleanupLocks = new Map<number, Promise<void>>()

  /** Reopen must observe the results of any removal already in progress. */
  async #withCleanupLock<T>(projectId: number, work: () => Promise<T>): Promise<T> {
    const previous = this.#cleanupLocks.get(projectId)
    const result = Promise.resolve(previous).then(work)
    const tail = result.then(() => {}, () => {})
    this.#cleanupLocks.set(projectId, tail)
    try {
      return await result
    } finally {
      if (this.#cleanupLocks.get(projectId) === tail) this.#cleanupLocks.delete(projectId)
    }
  }

  readonly #reclaiming = new Map<number, Promise<Cleared[] | null>>()

  /** Reuse one sweep when a tracker read and a capacity check arrive together. */
  reclaim(projectId: number): Promise<Cleared[] | null> {
    // Capacity checks can hold the checkout creation lock that Reopen's remake needs.
    if (this.#reopening.has(projectId)) return Promise.resolve(null)
    const running = this.#reclaiming.get(projectId)
    if (running) return running
    const sweep = this.#withCleanupLock(projectId, () => this.#reclaimFinished(projectId)).finally(() => this.#reclaiming.delete(projectId))
    this.#reclaiming.set(projectId, sweep)
    return sweep
  }

  async #reclaimFinished(projectId: number): Promise<Cleared[] | null> {
    const project = this.deps.projectById(projectId)
    if (!known(project)) return null
    const finished = this.deps.finished.of(project.uid)
    if (!finished.size || !this.#rowsOf(project, null).some(row => underFinished(row.space, finished) && isThere(row.folder))) return []
    const facts = await this.deps.worktreesOf(project)
    if (!facts || facts.sessionsUnread) return null
    const candidates = finishedWorktrees(facts, this.deps.finished.of(project.uid))
    const currentOwner = (worktree: SpaceWorktree) => this.#rowsOf(project, null).some(row =>
      row.folder === worktree.folder && row.branch === worktree.branch &&
      underFinished(row.space, this.deps.finished.of(project.uid)))
    const clearing = this.deps.clearing(project.path)
    const cleared = await clearWorktrees(candidates, {
      ...(this.deps.automaticClearing?.(project.path) ?? clearing),
      // The tracker-triggered reader caches answers. Reclaim needs a live answer for each removal.
      pull: clearing.pull,
      stillFinished: currentOwner,
      refresh: async (worktree) => {
        const current = await this.deps.worktreesOf(project)
        if (!current || current.sessionsUnread || !currentOwner(worktree)) return null
        return finishedWorktrees(current, this.deps.finished.of(project.uid)).find(one =>
          one.folder === worktree.folder && one.branch === worktree.branch && one.main === worktree.main) ?? null
      },
    }, 'merged')
    if (removedCount(cleared)) this.#sayTidy(project, cleared, [])
    return cleared
  }

  async reclaimForCapacity(projectId: number): Promise<string> {
    const cleared = await this.reclaim(projectId)
    const project = this.deps.projectById(projectId)
    if (!cleared || !known(project)) return 'Could not verify which finished worktrees are safe to remove.'
    const byFolder = new Map(cleared.map(one => [one.folder, one]))
    const tree = spaceTree(project.path)
    const remaining = this.#rowsOf(project, null).filter(row => isThere(row.folder))
    const reasons = remaining.slice(0, 12).map(row => {
      const result = byFolder.get(row.folder)
      const name = plain(namesOf(tree, row.space.split('/')))
      return result?.outcome === 'kept' ? `${name} (${result.said})` : name
    })
    if (remaining.length > reasons.length) reasons.push(`and ${remaining.length - reasons.length} more`)
    return `Automatic cleanup freed ${count(removedCount(cleared), 'folder')}. ${remaining.length} still occupy slots: ${reasons.join(', ')}.`
  }

  /** The folders of a project Kehikot made that are still there: what the limit counts. */
  crowd(project: Known): CareFolder[] {
    const held = this.deps.trackers.rowsHeld(project.path)
    const tree = spaceTree(project.path)
    return this.#rowsOf(project, null)
      .filter((row) => isThere(row.folder))
      .map((row) => {
        const change = changeOn(held, row.branch)
        return { space: row.space.split('/'), name: namesOf(tree, row.space.split('/')), merged: change ? change.state === 'merged' : null, activeAt: activeAt(row.folder) }
      })
  }
}

export const checkoutCareDesk = (deps: CareDeps): CheckoutCareDesk => new CheckoutCareDesk(deps)
