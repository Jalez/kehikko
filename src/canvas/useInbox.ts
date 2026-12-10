import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ActivityItem } from 'kehikot-module-protocol'

import { clearStored, placeOpened, storedFor, type Where } from '@/shared/activity.ts'
import {
  REREPORT_GRACE_MS,
  applyList,
  foldNameless,
  folderName,
  freshness,
  isDismissable,
  isDismissed,
  isLive,
  isOpen,
  isOffer,
  isSeen,
  rowKey,
  unreportedAfter,
  withNameless,
  type Entry,
  type NoticeLine,
} from '@/shared/inbox.ts'
import {
  fetchInbox,
  postAct,
  postAnswer,
  postMigrate,
  postNotice,
  postReport,
  postUse,
  type Act,
  type Narrowing,
  type Said,
  type Snapshot,
} from '@/host/inboxClient.ts'
import { unmuted } from '@/host/inboxUse.ts'
import { isMuted, isReservedId } from '@/shared/hostIds.ts'
import { NOTICES_MODULE } from '@/shared/noticeBoard.ts'
import { MENTIONS_MODULE } from '@/shared/whatsNewMentions.ts'

const NONE: readonly Entry[] = []
const NO_MODULES: ReadonlySet<string> = new Set()

/** A project as the Inbox needs it: what a tagged item names (`path`) and what a person reads (`name`). */
export interface ProjectRef {
  id: number
  name: string
  path: string
  /** Its permanent id (2.1.0), what an item's `projectId` names; null or absent when the host has none. */
  uid?: string | null
}
const NO_PROJECTS: readonly ProjectRef[] = []

/** A folder as it is compared: without a trailing slash. */
const folder = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, '') : path)

/**
 * A tagged list (protocol 1.8.0) as one complete list per project: each item
 * under the project its `projectId` names (2.1.0), else the one whose folder its `project` names — the open one when it
 * names none — without the field; every project in `before` (where the module
 * reported last time, or holds open items) that it names nothing in now gets `[]`. An item naming a
 * folder no project is in is counted in `unknown` and kept nowhere.
 */
export function byProject(
  list: readonly ActivityItem[],
  open: number | null,
  projects: readonly ProjectRef[],
  before: readonly number[] = [],
): { lists: Map<number, ActivityItem[]>; unknown: number } {
  const byFolder = new Map(projects.map((one) => [folder(one.path), one.id]))
  /* An item's `projectId` (2.1.0) first: the folder it names may be where the
     project WAS, and the id is the project wherever it is now. */
  const byUid = new Map(projects.flatMap((one) => (one.uid ? [[one.uid, one.id] as const] : [])))
  const lists = new Map<number, ActivityItem[]>()
  let unknown = 0
  for (const { project: path, projectId, ...item } of list) {
    const id =
      path === undefined
        ? open
        : ((projectId !== undefined ? byUid.get(projectId) : undefined) ?? byFolder.get(folder(path)) ?? null)
    if (id === null) {
      unknown += 1
      continue
    }
    lists.set(id, [...(lists.get(id) ?? []), item])
  }
  for (const id of before) if (!lists.has(id)) lists.set(id, [])
  return { lists, unknown }
}

/**
 * The projects whose record holds open entries of one module: places that module
 * must be told `[]` for when its complete list no longer names them, even if this
 * page never reported there (after a reload, or a module restart, `sent` is empty).
 */
export function projectsHolding(snaps: Readonly<Record<number, Snapshot | undefined>>, module: string): number[] {
  return Object.entries(snaps).flatMap(([id, snap]) =>
    snap?.open.some((entry) => entry.module === module && isOpen(entry)) ? [Number(id)] : [],
  )
}

/**
 * The same item, as one key: one project, one module, one item id, in one state since one time.
 * An item whose key this page has held is never news again; a new state or a new `since` is a new
 * key. The modules are held to keeping `since` steady while the thing stays in its state.
 */
export const sameItem = (project: number, entry: Pick<Entry, 'module' | 'id' | 'state' | 'entered'>): string =>
  `${project}\u0000${rowKey(entry)}\u0000${entry.state}\u0000${entry.entered}`

/** What the page shows of an act on an entry before the server answers; an act with none is not guessed at. */
const GUESSES: Partial<Record<Act, (one: Entry) => Entry[]>> = {
  took: (one) => (isOffer(one) ? [] : [one]),
  seen: (one) => [one.state === 'done' ? { ...one, seen: one.entered } : one],
  dismiss: (one) => [isDismissable(one) ? { ...one, dismissed: one.entered } : one],
  undismiss: (one) => [isDismissed(one) ? { ...one, dismissed: null } : one],
}

/** The keys of those a dismissal puts away now: not what it may not, and not what was away already. */
function dismissing(entries: readonly Entry[], keys: readonly { module: string; id: string }[]): { module: string; id: string }[] {
  const wanted = new Set(keys.map(rowKey))
  return entries
    .filter((one) => wanted.has(rowKey(one)) && isDismissable(one) && !isDismissed(one))
    .map(({ module, id }) => ({ module, id }))
}

/** Another project's live entries, for the Inbox to show under that project's name. */
export interface Elsewhere {
  project: ProjectRef
  /** The revision of that project's record these are of. */
  rev: number
  entries: readonly Entry[]
}

/**
 * How long a module may be on no kehikko of the project, having been on one,
 * before what it had open closes: an undo, or a move to another kehikko, is not a removal.
 */
export const DROP_GRACE_MS = 6000

/**
 * How often a list that says nothing new is posted again, so that the record
 * knows when the module was last heard (the server moves the revision no more often either).
 */
export const HEARD_EVERY_MS = 60_000

/**
 * The Inbox as the page holds it: a replica of the server's record of the
 * open project (`server/inbox/inbox.ts`), kept in step by posting each module's list
 * and by the server's word that something changed.
 *
 * What a module reports goes to the server, which owns the timeline (the same
 * pure `applyList` runs here for an immediate mark and there for the record).
 * What the server answers replaces what this page guessed. A person's seeing,
 * dismissing and forgetting go the same road.
 *
 * A module that stops answering closes nothing: its work can outlive its
 * server. Its entries stay, marked `quiet` by the server, and count and are
 * gone to by Next as before.
 *
 * `placed` is the set of modules whose container is on a kehikko of the
 * project, or `null` while not known. One this page saw there that stays off
 * every kehikko of it for the grace has what it had open closed as `gone`:
 * nothing would say it again. A module never seen there (it reports on this
 * project from another) keeps its own.
 *
 * The host's own items (the tracker notices) have no container and are never
 * closed for that: no page is a module under one of the host's ids (`isReservedId`).
 *
 * `greeted(module)` is told when a module's page answers a greeting — a page
 * that is new: the host page loaded, the module restarted or was updated, its
 * frame reloaded. That page's list is the module's word from then on. If it
 * sends none within `rereportMs`, what the record holds open for the module
 * (in the open project and wherever else it holds some) closes as
 * `unreported`: a dot must not stand on what a page that is gone once said.
 * The grace begins when the module is `answering`: a page whose server is down
 * has nothing to say its list from.
 *
 * `at` is where the person is. A `done` item is seen when they ARRIVE at its
 * place (a change of epic, parts or kehikko) or press it; one that finishes
 * while its place is already open stays green until one of those.
 *
 * `notify` is told once for each entry that ENTERS attention or done as news
 * (the server decides what is news), unless its place is open on screen. An
 * entry of another project is told with that project's id.
 *
 * ## Every project, not only the open one
 *
 * Switching project used to silence the others: their wake-ups were dropped
 * and only the open project's record was read. Now every project's record is
 * held (`others`), read again whenever the server says it changed, and what
 * enters attention or done there is news like any other.
 *
 * A module whose things span projects (an agent session keeps running after
 * the person switches project) tags each item with its project's folder
 * (protocol 1.8.0, `ActivityItem.project`). Its list is then its complete list
 * across every project: each item is filed under the project it names, and a
 * project it reported to before and names nothing in now is told `[]`. The
 * answer says `projects: true`, which is how the module learns it may.
 *
 * ## "Use inbox"
 *
 * `muted` is the modules the person turned "Use inbox" off for (`host/inboxUse.ts`), as the server's
 * last answer said. Their reports are still posted and kept; `open`, `live` and `others` leave them
 * out, so nothing of theirs is drawn, counted or gone to by Next, and `notify` is never told of
 * them. `all` is the record as held, for what keeps the record (`use` is the switch).
 */
/**
 * Whether news is held back because the person is looking at it: its place is open, which can only be so in
 * the open project.
 */
export function inView(entry: Entry, project: number, open: number | null, at: Where): boolean {
  return project === open && placeOpened(entry.place, at)
}

export function useInbox(options: {
  project: number | null
  /** Every project the host knows, to file a tagged item under and to read the record of. */
  projects?: readonly ProjectRef[]
  placed: ReadonlySet<string> | null
  /** The modules whose servers answer, or `null` while not known. */
  answering: ReadonlySet<string> | null
  at: Where
  nameOf: (module: string) => string
  graceMs?: number
  /** How long a module's new page has to say its list again. */
  rereportMs?: number
  notify?: (entry: Entry, project: number) => void
}) {
  const { project, placed, at, graceMs = DROP_GRACE_MS, rereportMs = REREPORT_GRACE_MS } = options
  const projects = options.projects ?? NO_PROJECTS
  const projectsRef = useRef(projects)
  projectsRef.current = projects
  const [snaps, setSnaps] = useState<Record<number, Snapshot>>({})
  const snapsRef = useRef<Record<number, Snapshot>>({})
  const setSnap = useCallback((id: number, next: Snapshot | ((was: Snapshot | undefined) => Snapshot)) => {
    const value = typeof next === 'function' ? next(snapsRef.current[id]) : next
    snapsRef.current = { ...snapsRef.current, [id]: value }
    setSnaps(snapsRef.current)
  }, [])

  const projectRef = useRef(project)
  projectRef.current = project
  const atRef = useRef(at)
  atRef.current = at
  const nameRef = useRef(options.nameOf)
  nameRef.current = options.nameOf
  const notifyRef = useRef(options.notify)
  notifyRef.current = options.notify
  const answeringRef = useRef(options.answering)
  answeringRef.current = options.answering
  const loadedAt = useRef(Date.now())
  /** The last list sent for each (project, module) and when, to send an identical one once in `HEARD_EVERY_MS`. */
  const sent = useRef(new Map<string, { json: string; at: number }>())
  /** Posts out, by project; a server answer replaces the page's guess of a project only when none of that project's is waiting. */
  const waiting = useRef(new Map<number, number>())
  /** The last post out for each project: its answer is adopted before anything that waits on it here. */
  const lastPost = useRef(new Map<number, Promise<unknown>>())
  const chain = useRef<Promise<unknown>>(Promise.resolve())

  /**
   * Every (project, module, id, state, entered) this page has held or told: the SAME item. A read
   * of another project says what is news by what is not in here, so an item that closed and came
   * back unchanged (its module's page restarted slowly, say) is not news again. See `sameItem`.
   */
  const held = useRef(new Set<string>())
  /* The modules "Use inbox" is off for: machine-wide, so any project's answer says it. */
  const [muted, setMuted] = useState<ReadonlySet<string>>(NO_MODULES)
  const mutedRef = useRef(muted)
  mutedRef.current = muted
  const takeMuted = useCallback((list: readonly string[] | undefined) => {
    if (!list) return
    const was = mutedRef.current
    if (list.length === was.size && list.every((one) => was.has(one))) return
    mutedRef.current = new Set(list)
    setMuted(mutedRef.current)
  }, [])
  const adopt = useCallback(
    (id: number, snap: Snapshot | null) => {
      if (!snap) return
      for (const entry of snap.open) held.current.add(sameItem(id, entry))
      takeMuted(snap.muted)
      if ((waiting.current.get(id) ?? 0) > 0) return
      setSnap(id, snap)
    },
    [setSnap, takeMuted],
  )
  const queue = useCallback(<T,>(id: number, work: () => Promise<T>): Promise<T> => {
    waiting.current.set(id, (waiting.current.get(id) ?? 0) + 1)
    const run = chain.current.then(work, work)
    chain.current = run.then(
      () => undefined,
      () => undefined,
    )
    const out = run.finally(() => {
      waiting.current.set(id, (waiting.current.get(id) ?? 1) - 1)
    })
    lastPost.current.set(id, out)
    return out
  }, [])

  const open = useMemo<readonly Entry[]>(() => (project === null ? NONE : (snaps[project]?.open ?? NONE)), [project, snaps])
  /* What the person is shown: the record without the muted modules, and what identifies nothing in one row a module. */
  const openFolder = folderName(projects.find((one) => one.id === project)?.path)
  const shown = useMemo(() => foldNameless(unmuted(open, muted), openFolder), [open, muted, openFolder])
  const openRef = useRef(shown)
  openRef.current = shown
  const rev = project === null ? 0 : (snaps[project]?.rev ?? 0)
  const earlier = project === null ? 0 : (snaps[project]?.earlier ?? 0)

  /* Read on a project switch; the storage of the page before the Inbox is
     handed over once and then removed. */
  useEffect(() => {
    if (project === null) return
    let cancelled = false
    void (async () => {
      const stored = storedFor(typeof window === 'undefined' ? null : window.localStorage, project)
      if (stored) {
        const done = await postMigrate(project, stored.seen, stored.told)
        if (done) clearStored(window.localStorage, project)
        if (!cancelled && done) adopt(project, done)
      }
      const got = await fetchInbox(project, { join: true })
      if (!cancelled) adopt(project, got)
    })()
    return () => {
      cancelled = true
    }
  }, [project, adopt])

  /** What has been told as news, so a report's answer and a wake-up's read do not tell one thing twice. */
  const told = useRef(new Set<string>())
  const forward = useCallback((id: number, news: readonly Entry[]) => {
    const fresh = news.filter((entry) => {
      const said = sameItem(id, entry)
      held.current.add(said)
      if (told.current.has(said)) return false
      told.current.add(said)
      return true
    })
    /* Several that identify nothing are one thing told, as they are one row. */
    for (const entry of foldNameless(fresh, folderName(projectsRef.current.find((one) => one.id === id)?.path))) {
      /* Muted: held and told, so turning it back on does not sound what happened meanwhile. */
      if (isMuted(entry, mutedRef.current)) continue
      if (inView(entry, id, projectRef.current, atRef.current)) continue
      notifyRef.current?.(entry, id)
    }
  }, [])

  /** Read again: the server said something changed, or the stream reopened. Any project, not only the open one. */
  const refresh = useCallback(
    (id?: number, rev?: number | null) => {
      /* No id: the stream reopened, and anything may have changed anywhere. */
      const which = id === undefined ? [...new Set([...(projectRef.current === null ? [] : [projectRef.current]), ...projectsRef.current.map((one) => one.id)])] : [id]
      const read = (one: number): void => {
        /* The news names the revision it is about; this page may hold it already. */
        if (rev != null && rev <= (snapsRef.current[one]?.rev ?? -1)) return
        /* Or is about to: this page's own post to that project is out, and the news of what it changed can
           come down the stream before its answer, which carries the record. Judged again once that answer
           is adopted, so a page reporting a module's list does not read back what it was just answered. */
        const out = lastPost.current.get(one)
        if (rev != null && out && (waiting.current.get(one) ?? 0) > 0) {
          void out.then(
            () => read(one),
            () => read(one),
          )
          return
        }
        void fetchInbox(one).then((got) => {
          const was = snapsRef.current[one]
          if (!got) return
          if (was && got.rev === was.rev) {
            /* The host started again, say: the record is the same, and what is known of its modules is not. */
            if (freshness(got.open) !== freshness(was.open)) adopt(one, got)
            return
          }
          /* Another project's record has no report of this page's behind it to say what is news:
             what entered attention or done since the last read is. The first read is not news. */
          /* In the open project only the What's new mentions (`MENTIONS_MODULE`) are told this way:
             no page reports them, so a read is the only way their news arrives. The other host
             lists stay quiet there, as before. */
          const open = one === projectRef.current
          if (was) {
            /* News is what this page has never held in that state since that time: not an item that
               closed and came back as it was, which the open entries alone cannot tell. */
            forward(
              one,
              got.open.filter((entry) => {
                if (open && entry.module !== MENTIONS_MODULE) return false
                /* A notice proposed to be kept makes no sound and no toast, in any project (protocol 2.114.0). */
                if (entry.state === 'working' || !isLive(entry) || entry.module === NOTICES_MODULE) return false
                return !held.current.has(sameItem(one, entry))
              }),
            )
          }
          adopt(one, got)
        })
      }
      for (const one of which) read(one)
    },
    [adopt, forward],
  )

  /* Every project's record, read once each project is known: what is going on elsewhere is the point. */
  const known = projects.map((one) => one.id).join(',')
  useEffect(() => {
    let cancelled = false
    for (const one of projectsRef.current) {
      if (one.id === projectRef.current || snapsRef.current[one.id]) continue
      void fetchInbox(one.id, { join: true }).then((got) => {
        if (!cancelled && !snapsRef.current[one.id]) adopt(one.id, got)
      })
    }
    return () => {
      cancelled = true
    }
  }, [known, adopt])

  /** One module's complete list for one project: marked now, posted, and the server's answer adopted. */
  const reportTo = useCallback(
    (id: number, from: string, list: ActivityItem[]) => {
      const key = `${id}\u0000${from}`
      const json = JSON.stringify(list)
      const now = Date.now()
      const last = sent.current.get(key)
      if (last?.json === json && now - last.at < HEARD_EVERY_MS) return
      sent.current.set(key, { json, at: now })
      const name = nameRef.current(from)
      /* Marked now by the same rule the server applies; replaced by its answer. */
      setSnap(id, (was) => {
        const base = was ?? { rev: 0, open: [], earlier: 0 }
        const mine = base.open.filter((one) => one.module === from)
        const applied = applyList(mine, from, name, list, { now, loadedAt: loadedAt.current })
        /* What did not change is not in `puts`, and stands. */
        const put = new Set(applied.puts.map(rowKey))
        const rest = base.open.filter((one) => !put.has(rowKey(one)))
        return { rev: base.rev, earlier: base.earlier, open: [...rest, ...applied.puts.filter((one) => one.closed === null)] }
      })
      void queue(id, () => postReport({ project: id, module: from, name, items: list, loadedAt: loadedAt.current })).then(
        (got) => {
          if (!got) {
            sent.current.delete(key)
            return
          }
          forward(id, got.news)
          adopt(id, got)
        },
      )
    },
    [adopt, forward, queue, setSnap],
  )

  /**
   * `activity.set` from one module. A list with no `project` on any item is the
   * open project's, and is declined, with the reason, when none is open. One
   * that tags its items is filed by project (see the top).
   */
  /** When each module's page last answered a greeting, and when it last sent a list. */
  const greetedAt = useRef(new Map<string, number>())
  const heardAt = useRef(new Map<string, number>())

  const receive = useCallback(
    (from: string, list: ActivityItem[]) => {
      heardAt.current.set(from, Date.now())
      const open = projectRef.current
      if (!list.some((item) => item.project !== undefined)) {
        if (open === null) {
          return { outcome: 'declined' as const, taken: 0, why: 'No project is open, so there is nothing for this to be about.', projects: true, roots: true }
        }
        reportTo(open, from, list)
        return { outcome: 'taken' as const, taken: list.length, why: '', projects: true, roots: true }
      }
      /* Where this page reported before, and where the record still holds this module's open items. */
      const before = [
        ...new Set([
          ...[...sent.current.keys()].flatMap((key) => {
            const [id, module] = key.split('\u0000')
            return module === from ? [Number(id)] : []
          }),
          ...projectsHolding(snapsRef.current, from),
        ]),
      ]
      const { lists, unknown } = byProject(list, open, projectsRef.current, before)
      for (const [id, items] of lists) reportTo(id, from, items)
      const taken = list.length - unknown
      return {
        outcome: 'taken' as const,
        taken,
        why: unknown ? `${unknown} of these name a project Kehikot does not know, and were not kept.` : '',
        projects: true,
        /* Protocol 2.142.0: a place may name Root (`space: []`), and this host goes there. */
        roots: true,
      }
    },
    [reportTo],
  )

  /** One legacy `kehikot.notifications@1` line, kept as an entry born closed. */
  const notice = useCallback(
    (from: string, line: NoticeLine, kehikko?: string) => {
      const id = projectRef.current
      if (id === null) return
      void queue(id, () =>
        postNotice({ project: id, module: from, name: nameRef.current(from), line, ...(kehikko ? { kehikko } : {}) }),
      ).then((got) => adopt(id, got))
    },
    [adopt, queue],
  )

  /** What each project's last dismissal put away, for its Undo: one press, one batch, and only the last. */
  const dismissed = useRef(new Map<number, { module: string; id: string }[]>())
  const act = useCallback(
    (
      what: Act,
      named: readonly { module: string; id: string }[] | undefined,
      narrowing?: Narrowing | null,
      /** Another project's record; the open one's when absent. */
      inProject?: number,
    ) => {
      const id = inProject ?? projectRef.current
      if (id === null) return
      const have = snapsRef.current[id]?.open ?? NONE
      const keys = named && (what === 'seen' || what === 'dismiss') ? withNameless(unmuted(have, mutedRef.current), named) : named
      if (keys && what === 'dismiss') {
        const going = dismissing(have, keys)
        if (going.length) dismissed.current.set(id, going)
      }
      /* The guess, so the dot goes at once. */
      const guess = GUESSES[what]
      if (keys && guess) {
        const wanted = new Set(keys.map(rowKey))
        setSnap(id, (was) => {
          const base = was ?? { rev: 0, open: [], earlier: 0 }
          return { rev: base.rev, earlier: base.earlier, open: base.open.flatMap((one) => (wanted.has(rowKey(one)) ? guess(one) : [one])) }
        })
      }
      void queue(id, () => postAct({ project: id, do: what, ...(keys ? { keys } : {}), narrowing: narrowing ?? null })).then((got) =>
        adopt(id, got),
      )
    },
    [adopt, queue, setSnap],
  )

  /**
   * Take back the project's last dismissal, all of it, when `key` was part of it: how many are shown
   * again. Null when that was not the last thing put away. Called on the person's press alone.
   */
  const undismiss = useCallback(
    (key: { module: string; id: string }, inProject?: number): number | null => {
      const id = inProject ?? projectRef.current
      const batch = id === null ? undefined : dismissed.current.get(id)
      if (id === null || !batch?.some((one) => rowKey(one) === rowKey(key))) return null
      dismissed.current.delete(id)
      act('undismiss', batch, null, id)
      return batch.length
    },
    [act],
  )

  const see = useCallback((entries: readonly Entry[], inProject?: number) => {
    const fresh = entries.filter((one) => one.state === 'done' && !isSeen(one))
    if (fresh.length) act('seen', fresh.map((one) => ({ module: one.module, id: one.id })), null, inProject)
  }, [act])
  const dismiss = useCallback(
    (entries: readonly Entry[], inProject?: number) => {
      if (entries.length) act('dismiss', entries.map((one) => ({ module: one.module, id: one.id })), null, inProject)
    },
    [act],
  )

  /**
   * The person's answer to an entry's question (protocol 2.55.0). `pressed` is read by the caller,
   * synchronously, in the press's own handler (`pressFresh`): no press, nothing is sent. The server
   * sends it to the session the question names and marks the entry answered; its record is adopted.
   */
  const answer = useCallback(
    async (entry: Entry, said: Said, pressed: boolean, inProject?: number): Promise<{ ok: true } | { ok: false; why: string }> => {
      if (!pressed) return { ok: false, why: 'An answer is sent only on your own press.' }
      const id = inProject ?? projectRef.current
      if (id === null) return { ok: false, why: 'No project is open.' }
      const got = await queue(id, () => postAnswer({ project: id, module: entry.module, item: entry.id, said, pressed: true }))
      if (!got.ok) return got
      adopt(id, got.snapshot)
      return { ok: true }
    },
    [adopt, queue],
  )

  /* What a module taken off every kehikko of the project had open is closed, after the grace. */
  const modules = useMemo(
    () => [...new Set(open.filter(isOpen).map((one) => one.module))].sort().join('\u0001'),
    [open],
  )
  /** The modules this page saw on a kehikko of each project, until what they had open was closed. */
  const seenPlaced = useRef(new Map<number, Set<string>>())
  useEffect(() => {
    const id = project
    if (!placed || id === null) return
    const seen = seenPlaced.current.get(id) ?? new Set<string>()
    seenPlaced.current.set(id, seen)
    for (const module of placed) seen.add(module)
    const gone = modules.split('\u0001').filter((module) => seen.has(module) && !placed.has(module) && !isReservedId(module))
    if (!gone.length) return
    const close = () => {
      for (const module of gone) {
        seen.delete(module)
        sent.current.delete(`${id}\u0000${module}`)
        void queue(id, () =>
          postReport({ project: id, module, name: nameRef.current(module), items: [], unplaced: true, loadedAt: loadedAt.current }),
        ).then((got) => adopt(id, got))
      }
    }
    if (graceMs <= 0) {
      close()
      return
    }
    const timer = setTimeout(close, graceMs)
    return () => clearTimeout(timer)
  }, [placed, modules, project, graceMs, adopt, queue])

  /* A module's new page that has not said its list again: what the old one said closes. */
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => () => {
    for (const timer of timers.current) clearTimeout(timer)
    timers.current.clear()
  }, [])
  const greeted = useCallback(
    (module: string) => {
      if (isReservedId(module)) return
      greetedAt.current.set(module, Date.now())
      const look = () => {
        if (!unreportedAfter(greetedAt.current, heardAt.current, Date.now(), rereportMs).includes(module)) return
        /* Its server does not answer, so its page has had nothing to say its list from. */
        if (!answeringRef.current?.has(module)) {
          greetedAt.current.set(module, Date.now())
          later()
          return
        }
        greetedAt.current.delete(module)
        const where = [
          ...new Set([
            ...(projectRef.current === null ? [] : [projectRef.current]),
            ...projectsHolding(snapsRef.current, module),
          ]),
        ].filter((id) => snapsRef.current[id]?.open.some((one) => one.module === module && isOpen(one)))
        for (const id of where) {
          sent.current.delete(`${id}\u0000${module}`)
          setSnap(id, (was) => {
            const base = was ?? { rev: 0, open: [], earlier: 0 }
            return { rev: base.rev, earlier: base.earlier, open: base.open.filter((one) => one.module !== module) }
          })
          void queue(id, () =>
            postReport({ project: id, module, name: nameRef.current(module), items: [], unreported: true, loadedAt: loadedAt.current }),
          ).then((got) => adopt(id, got))
        }
      }
      const later = () => {
        const timer = setTimeout(() => {
          timers.current.delete(timer)
          look()
        }, rereportMs)
        timers.current.add(timer)
      }
      later()
    },
    [rereportMs, adopt, queue, setSnap],
  )

  /* Arriving. The first value is where the page opened, not an arrival. */
  const here = `${at.epic ?? ''}|${[...at.parts].sort().join(',')}|${at.kehikko ?? ''}`
  const was = useRef<string | null>(null)
  useEffect(() => {
    if (was.current === null) {
      was.current = here
      return
    }
    if (was.current === here) return
    was.current = here
    const arrived = openRef.current.filter(
      (one) => one.state === 'done' && !isSeen(one) && placeOpened(one.place, atRef.current),
    )
    if (arrived.length) see(arrived)
  }, [here, see])

  const live = useMemo(() => shown.filter(isLive), [shown])

  /* The other projects' live entries, each under its project; the ones with nothing live are left out. */
  const others = useMemo<readonly Elsewhere[]>(
    () =>
      projects
        .filter((one) => one.id !== project)
        .map((one) => ({ project: one, rev: snaps[one.id]?.rev ?? 0, entries: foldNameless(unmuted(snaps[one.id]?.open ?? NONE, muted).filter(isLive), folderName(one.path)) }))
        .filter((one) => one.entries.length > 0),
    [projects, project, snaps, muted],
  )

  /**
   * The person's "Use inbox" for one module: shown or hidden at once, then as the server answers.
   * Not taken: back as it was.
   */
  const use = useCallback(
    (module: string, on: boolean) => {
      const was = [...mutedRef.current]
      takeMuted(on ? was.filter((one) => one !== module) : [...new Set([...was, module])].sort())
      void postUse(module, on).then((got) => takeMuted(got ?? was))
    },
    [takeMuted],
  )

  return { open: shown, all: open, live, others, rev, earlier, muted, use, receive, greeted, notice, see, dismiss, undismiss, act, answer, refresh }
}
