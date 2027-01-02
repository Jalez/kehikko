import type { Database } from 'bun:sqlite'
import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

import {
  FULL_COMMIT_SHA, HOST_CALLER, SERVICE_CALLER_HEADER, SERVICE_PASS_HEADER, checkoutRemoveResult,
  checkoutsKeeperSchema, nodeAt, type CheckoutRemoveParams, type CheckoutRemoveResult, type MadeCheckout,
  type ServiceProvider, type SpaceNode, type TrackerRow,
} from 'kehikot-module-protocol'
import { mintServerPass } from 'kehikot-module-protocol/serve'

import { CARE_COUNTS, CARE_DEFAULT, CARE_SAYS, careCountOf, type CheckoutCare } from '../../src/shared/checkoutCare.ts'
import { changeOn } from './finishWorktrees.ts'
import { keyOf } from '../../src/shared/spaces.ts'
import type { CheckoutRow } from './spaceCheckoutRows.ts'
import type { SpaceChange } from './spaceChanges.ts'

/**
 * Finishing a space, and caring for the worktree folders this host made (`src/shared/checkoutCare.ts` has the
 * words and the pure rules).
 *
 * ## Who removes
 *
 * Finishing a space needs none of its worktrees left, at any depth under it (issue #611). Every finish — the
 * person's Finish, an agent's `finish_space` (`finishBy`), Finish on a quiet line — first removes the ones that are
 * safe through `clearWorktrees` (`finishWorktrees.ts`, the one place this host removes a worktree) and is refused,
 * with each one left said, while any holds work. Legacy finished spaces can also leave folders behind. Their own clean, idle worktrees are
 * checked on tracker readings and when the project reaches its limit, as well as on a tidy press.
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

export const isThere = (folder: string): boolean => {
  try {
    return statSync(folder).isDirectory()
  } catch {
    return false
  }
}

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
