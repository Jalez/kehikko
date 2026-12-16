import type { Database } from 'bun:sqlite'
import { LIMITS, type ActivityItem, type InboxBatchResult, type SpaceNode } from 'kehikot-module-protocol'

import { BATCH_BY, BATCH_MODULE, BATCH_SAYS, BATCH_UNDO_MS, batchId, batchIdIn, batchSaid } from '../../src/shared/batches.ts'
import type { Inbox } from './inbox.ts'
import { spaceNamed, spaceOfNamed } from '../../src/shared/spaceAddress.ts'
import { positional } from '../../src/shared/spaceHeld.ts'

/**
 * Several refs moved to one space, or no longer tracked, in ONE act with ONE Undo (protocol 2.172.0,
 * `inbox.adoptMany` / `inbox.untrackMany`, Jalez/kehikko#792). Words and ids: `src/shared/batches.ts`.
 *
 * The person's alone: reached only from this host's page (`POST /host/inbox/batch/*`, `PAGE_ONLY`), which takes a
 * module page's call only on the person's fresh press in that frame (`actNeedsPress` in `src/host/inboxDoor.ts`).
 * No MCP tool reaches it: agents adopt one item at a time at the door (`adopt_item`, `/kehikko-spaces`).
 *
 * - **Move** (`adoptMany`): each ref is filed in the target space through the one writer of a space's adopted refs
 *   (`editRef`). Where another space holds it as an adopted ref, that claim is dropped first: a real move. A ref a
 *   space's own plan names (not an adopted ref there) is that space's to let go, so it is left, with why, and
 *   nothing of it is changed. A ref already in the target is left as it is.
 * - **Don't track these** (`untrackMany`): each ref's tracker item is untracked (`notices.track`), as the one-item
 *   act does. A ref with no item, or one already untracked, is left.
 * - **The act** is one row of `inbox_batches` and one item of the host's list `kehikko.batches` (`batch:<n>`), with
 *   Undo while it is within `BATCH_UNDO_MS`. Undo puts every ref back where it was: out of the target, into each
 *   space it was moved from (with its parts), tracked again. Only once: an undone act says nothing more.
 */

/** What one ref was before a move: the spaces whose adopted claim was dropped, with their parts. */
interface Moved {
  ref: string
  from: { epic: string; parts: string[] }[]
}

interface Untracked {
  ref: string
  id: string
}

interface Record_ {
  id: number
  project: number
  kind: 'move' | 'untrack'
  /** The target space (move): the holding key's epic and parts, and the words it is said in. */
  epic: string | null
  parts: string[]
  where: string
  moved: Moved[]
  untracked: Untracked[]
  at: number
  undone: boolean
}

export interface BatchDeps {
  db: Database
  inbox: Pick<Inbox, 'report'>
  pathOf(project: number): string | null
  /** The project's spaces at their holding keys, with every ref each names (adopted or by its plan). */
  epics(root: string): readonly { epic: string; title: string; refs: readonly string[] }[]
  /** The project's tree of spaces (`spaceTreeView`): where a space is found, at any depth, with or without an epic record. */
  tree?(root: string): readonly SpaceNode[]
  /** Whether a space holds `ref` as an adopted ref, and in which parts (`epicRefHeld`). */
  held(root: string, epic: string, ref: string): { parts: string[] } | null
  editRef(root: string, epic: string, ref: string, parts: readonly string[], add: boolean): { outcome: 'changed' | 'unchanged' | 'declined'; why: string }
  /** The tracker items the refs answer for, by ref, and "Don't track this" on one. */
  notices: {
    idsOfRefs(project: number, refs: readonly string[]): ReadonlyMap<string, string>
    track(project: number, id: string, track: boolean): { rev: number } | null
  }
  /** The project's spaces or tracker items moved: notices said again, pages told. */
  changed(project: number): void
  /** The Inbox moved: pages read it again. */
  inboxChanged(project: number, rev: number): void
  now?: () => number
}

type Left = InboxBatchResult['left']

export class Batches {
  constructor(private readonly deps: BatchDeps) {
    deps.db.exec(`
      create table if not exists inbox_batches (
        id      integer primary key autoincrement,
        project integer not null references projects(id) on delete cascade,
        data    text    not null,
        at      integer not null
      );
    `)
  }

  #now(): number {
    return (this.deps.now ?? Date.now)()
  }

  #declined(why: string): InboxBatchResult {
    return { outcome: 'declined', changed: 0, act: null, said: '', left: [], why }
  }

  #file(record: Omit<Record_, 'id'>): Record_ {
    const id = this.deps.db
      .query<{ id: number }, [number, string, number]>('insert into inbox_batches (project, data, at) values (?, ?, ?) returning id')
      .get(record.project, '{}', record.at)!.id
    const whole = { ...record, id }
    this.#save(whole)
    return whole
  }

  #save(record: Record_): void {
    this.deps.db.query('update inbox_batches set data = ? where id = ?').run(JSON.stringify(record), record.id)
  }

  #record(project: number, id: number): Record_ | null {
    const row = this.deps.db.query<{ data: string }, [number, number]>('select data from inbox_batches where id = ? and project = ?').get(id, project)
    if (!row) return null
    try {
      return JSON.parse(row.data) as Record_
    } catch {
      return null
    }
  }

  #done(record: Omit<Record_, 'id'>, left: Left): InboxBatchResult {
    const changed = record.kind === 'move' ? record.moved.length : record.untracked.length
    if (changed === 0) return { outcome: 'done', changed: 0, act: null, said: '', left: left.slice(0, LIMITS.BATCH_REFS), why: '' }
    const filed = this.#file(record)
    this.deps.changed(record.project)
    this.say(record.project)
    return {
      outcome: 'done',
      changed,
      act: { module: BATCH_MODULE, id: batchId(filed.id) },
      said: batchSaid(filed),
      left: left.slice(0, LIMITS.BATCH_REFS),
      why: '',
    }
  }

  /** `inbox.adoptMany`: every ref filed in `epic`/`parts`, moved from where another space's adopted claim held it. */
  adoptMany(project: number, refs: readonly string[], epic: string, parts: readonly string[]): InboxBatchResult {
    const root = this.deps.pathOf(project)
    if (!root) return this.#declined(BATCH_SAYS.noProject)
    const spaces = this.deps.epics(root)
    /*
     * The space is found in the tree, by its epic and parts as held or by position: one moved up from a part has no
     * epic record of its own, and its refs are kept at the part of its old epic it holds.
     */
    const asked = epic
    const tree = this.deps.tree?.(root) ?? []
    const named = tree.length ? spaceOfNamed(tree, epic, parts) : null
    if (named) ({ epic, parts } = named)
    const found = spaces.find((one) => one.epic === epic)
    if (!found) return this.#declined(`This project has no space ${asked}.`)
    /* Said by the space's own names where the tree has it: a moved space is not its old epic's part. */
    const path = named && !positional(tree, named.ids) ? spaceNamed(tree, { ids: named.ids }) : null
    const target = path?.ok ? { ...found, title: path.path.map((step) => step.name ?? step.id).join(' › ') } : found
    const left: Left = []
    const moved: Moved[] = []
    for (const ref of new Set(refs)) {
      const others = spaces.filter((one) => one.epic !== epic && one.refs.includes(ref))
      const here = this.deps.held(root, epic, ref)
      const plain = (one: { epic: string }) => this.deps.held(root, one.epic, ref) === null
      if (others.length === 0 && (here !== null || target.refs.includes(ref))) {
        left.push({ ref, why: BATCH_SAYS.already(target.title) })
        continue
      }
      /* A plan names it there: that space's to let go. Nothing of this ref is changed. */
      const planned = others.find(plain)
      if (planned) {
        left.push({ ref, why: BATCH_SAYS.planned(planned.title) })
        continue
      }
      const from: Moved['from'] = []
      let failed: string | null = null
      for (const one of others) {
        const had = this.deps.held(root, one.epic, ref)!
        const out = this.deps.editRef(root, one.epic, ref, [], false)
        if (out.outcome === 'declined') {
          failed = out.why
          break
        }
        from.push({ epic: one.epic, parts: had.parts })
      }
      const into = failed === null ? this.deps.editRef(root, epic, ref, parts, true) : null
      if (failed !== null || into?.outcome === 'declined') {
        /* Put back what was taken out for it: a ref is moved whole or not at all. */
        for (const one of from) this.deps.editRef(root, one.epic, ref, one.parts, true)
        left.push({ ref, why: (failed ?? into?.why ?? '').slice(0, LIMITS.REASON) || BATCH_SAYS.notWritten })
        continue
      }
      moved.push({ ref, from })
    }
    return this.#done({ project, kind: 'move', epic, parts: [...parts], where: target.title, moved, untracked: [], at: this.#now(), undone: false }, left)
  }

  /** `inbox.untrackMany`: nothing more told about each ref's tracker item here. */
  untrackMany(project: number, refs: readonly string[]): InboxBatchResult {
    if (!this.deps.pathOf(project)) return this.#declined(BATCH_SAYS.noProject)
    const ids = this.deps.notices.idsOfRefs(project, refs)
    const left: Left = []
    const untracked: Untracked[] = []
    for (const ref of new Set(refs)) {
      const id = ids.get(ref)
      if (!id) {
        left.push({ ref, why: BATCH_SAYS.noItem })
        continue
      }
      if (!this.deps.notices.track(project, id, false)) {
        left.push({ ref, why: BATCH_SAYS.noItem })
        continue
      }
      untracked.push({ ref, id })
    }
    return this.#done({ project, kind: 'untrack', epic: null, parts: [], where: '', moved: [], untracked, at: this.#now(), undone: false }, left)
  }

  /** `inbox.undo` of a batch's item: every ref back where it was, once. */
  undo(project: number, itemId: string): { outcome: 'done' | 'declined'; changed: number; why: string } {
    const id = batchIdIn(itemId)
    const record = id === null ? null : this.#record(project, id)
    const root = this.deps.pathOf(project)
    if (!record || record.undone || !root || this.#now() - record.at > BATCH_UNDO_MS) return { outcome: 'declined', changed: 0, why: BATCH_SAYS.nothingToUndo }
    let changed = 0
    if (record.kind === 'move' && record.epic) {
      for (const one of record.moved) {
        this.deps.editRef(root, record.epic, one.ref, [], false)
        for (const was of one.from) this.deps.editRef(root, was.epic, one.ref, was.parts, true)
        changed += 1
      }
    } else {
      for (const one of record.untracked) if (this.deps.notices.track(project, one.id, true)) changed += 1
    }
    this.#save({ ...record, undone: true })
    this.deps.changed(project)
    this.say(project)
    return { outcome: 'done', changed, why: '' }
  }

  /** The host's list for a project: each act within its Undo, not undone. */
  say(project: number): void {
    const since = this.#now() - BATCH_UNDO_MS
    const items: ActivityItem[] = []
    for (const row of this.deps.db.query<{ data: string }, [number, number]>('select data from inbox_batches where project = ? and at > ? order by id desc limit 50').all(project, since)) {
      try {
        const record = JSON.parse(row.data) as Record_
        if (!record.undone) items.push(batchItem(record))
      } catch {
        /* A row that does not read says nothing. */
      }
    }
    const out = this.deps.inbox.report(project, BATCH_MODULE, BATCH_BY, items, { origin: 'host' })
    this.deps.inboxChanged(project, out.rev)
  }

  /** On start: every project with an act or an open item says its list again (what outlived a restart, what is past its Undo). */
  restate(): void {
    const projects = this.deps.db
      .query<{ project: number }, [string]>('select project from inbox_batches union select project from inbox_items where module = ? and closed is null')
      .all(BATCH_MODULE)
      .map((row) => row.project)
    for (const project of new Set(projects)) {
      try {
        this.say(project)
      } catch (error) {
        console.warn(`kehikko: the Inbox's batch acts of project ${project} could not be said: ${(error as Error).message}`)
      }
    }
  }
}

function batchItem(record: Record_): ActivityItem {
  return {
    id: batchId(record.id),
    state: 'done',
    priority: 'low',
    label: batchSaid(record).slice(0, LIMITS.ACTIVITY_LABEL),
    detail: BATCH_SAYS.detail(record.kind === 'move' ? record.moved.map((one) => one.ref) : record.untracked.map((one) => one.ref)).slice(0, LIMITS.ACTIVITY_DETAIL),
    since: record.at,
  } as ActivityItem
}
