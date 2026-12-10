import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState, type Dispatch, type ReactNode } from 'react'

import type { AutoTold } from '@/shared/autoUpdates.ts'
import {
  applyUpdate,
  cancelUpdate,
  armRestartAnyway,
  askedModule,
  confirmRestartAnyway,
  fetchUpdates,
  LeftRunning,
  offersAppRestart,
  onUpdatesChanged,
  OPEN_UPDATES,
  postAutoUpdates,
  requestRestart,
  restartModule,
  type Checkout,
  type NotRestarted,
} from '@/host/updates.ts'
import { derive, idsToUpdate, initialState, outcomeOf, updatesReducer, type EngineAction, type Next } from '@/host/updatesEngine.ts'
import { watchApp, type AppEngine, type AppUpdateStatus } from '@/host/appUpdate.ts'
import { openModuleList } from '@/host/moduleList.ts'
import { askRestart, onRestartChanged, restartNow, restartState } from '@/host/restartQueue.ts'
import { ON_FOCUS_AFTER_MS, shouldCheckOnOpen } from '@/host/updateModel.ts'
import { useModuleNotes, useReleaseNotes } from './ReleaseNotes.tsx'
import { hasNotes, worksSaid, type ModuleRelease } from '@/shared/moduleReleases.ts'
import { pokeWhatsNew, readInUpdates } from '@/host/whatsNewClient.ts'
import { useJobSteps } from './StepProgress.tsx'

/* The update engine the Updates menu (`Updates.tsx`) and the module list read. How the update system
   behaves — who restarts what, the two ways a check happens, what a cancel stops — is said in `Updates.tsx`. */

const BACKGROUND_EVERY_MS = 30 * 60_000
const FIRST_CHECK_AFTER_MS = 5_000
/**
 * How long the mark takes to draw itself once — the last strut starts at 1.8s
 * and draws for 0.4s (`.strut` in `index.css`). A result that arrives sooner
 * waits for it, so a fast check is a finished cube and not a flicker of half
 * of one. Cancel does not wait.
 */
export const MARK_DRAWN_MS = 2_300

/** Resolves once the mark has drawn since `since`, or at once on a cancel. */
function drawn(since: number, signal: AbortSignal, markMs: number): Promise<void> {
  const left = markMs - (Date.now() - since)
  if (left <= 0 || signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, left)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })
}

/** How many of an "Update all" this page runs at once. The server takes its own turns as well (`server/base/jobSteps.ts`). */
export const UPDATES_AT_ONCE = 2

/**
 * How long an armed "Restart anyway" stays armed in the page. Longer than the
 * four seconds a clear gets (`Clearing.tsx`): that one arms a label, and this
 * one a sentence somebody has to read first. The server holds its side for
 * longer still (`ARMED_FOR_MS`), so a press inside this is never late there.
 */
export const DISARM_ANYWAY_AFTER_MS = 10_000

/** How often a page that finds an update already running asks whether it has finished. */
const PROGRESS_EVERY_MS = 2_000

/**
 * The module list closed while these modules wore their "Updated" badge: the person has seen it.
 * The badge goes, and the release each moved to is acknowledged in the one What's new record
 * (`readInUpdates`), as reading its notes in the row would.
 */
function useUpdatesSeen(checkouts: readonly ({ id: string } | Checkout)[], dispatch: Dispatch<EngineAction>) {
  return useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return
      for (const id of ids) {
        const one = checkouts.find((it) => it.id === id)
        const to = one && 'release' in one ? one.release?.installed : null
        if (to) readInUpdates(id, null, to)
      }
      dispatch({ type: 'updatesSeen', ids })
    },
    [checkouts, dispatch],
  )
}

/** The release-notes dialogs the engine opens: the app's, a module's "What's new", and what an automatic update moved through. */
function useNotesDialogs() {
  const notes = useReleaseNotes()
  /* A module's "What's new": every release since the one it runs. */
  const moduleNotes = useModuleNotes()
  /* "Updated automatically" › changelog: what one update moved through. */
  const [moved, setMoved] = useState<{ one: AutoTold['updated'][number]; repo: string | null; opener: HTMLElement } | null>(null)
  const [movedOpen, setMovedOpen] = useState(false)
  useEffect(() => {
    if (moved) setMovedOpen(true)
  }, [moved])
  const notesOpen = notes.open || moduleNotes.open || movedOpen
  const showModuleNotes = (id: string, name: string, release: ModuleRelease, opener: HTMLElement) => {
    if (hasNotes(release)) {
      /* Read here, they need not be told again after the update: "What's new" leaves them out. */
      readInUpdates(id, release.installed, release.notes[0]!)
      const works = Object.fromEntries(
        release.notes.flatMap((tag) => {
          const said = worksSaid(release, tag)
          return said ? [[tag, said]] : []
        }),
      )
      moduleNotes.show({ repo: release.repo, name, tags: release.notes, works, opener })
    }
  }
  return { notes, moduleNotes, moved, setMoved, movedOpen, setMovedOpen, notesOpen, showModuleNotes }
}

/**
 * The desktop app's updater: the shell's push, "Restart to update" and the
 * work queue that may hold it (`restartQueue.ts`). Its status goes to the
 * engine's state; `engine` is null outside the app.
 */
function useAppUpdater(dispatch: Dispatch<EngineAction>, version: string | null) {
  /** The desktop app's updater commands. Null outside the app. */
  const engine = useRef<AppEngine | null>(null)
  const tookApp = useCallback((status: AppUpdateStatus | null) => {
    if (status) dispatch({ type: 'appStatus', status })
  }, [dispatch])

  /* Listen to the shell's push, and ask once now — which is also what tells
     the shell this page draws updates, so it keeps its own alert to itself. */
  useEffect(() => {
    const link = watchApp(tookApp)
    engine.current = link.engine
    return () => link.stop()
  }, [tookApp])

  const installNow = () => {
    const link = engine.current
    if (!link) return
    /* The shell pushes `installing` and then relaunches; say so meanwhile. */
    dispatch({ type: 'appInstalling' })
    void link.apply()
  }

  /* "Restart to update": the host asks the work queue to hold it behind queued runs first; not held, it goes now. */
  const applyApp = () => {
    if (!engine.current) return
    void askRestart(version).then((asked) => {
      if (asked.held) dispatch({ type: 'held', held: asked.restart })
      else installNow()
    })
  }

  /* Restart now, past the hold. */
  const restartPastHold = () => {
    dispatch({ type: 'held', held: null })
    void restartNow(version).then(installNow)
  }

  /* The queue let it go, or it was cancelled there: read what is held, and apply an update it let go. */
  useEffect(() => {
    const read = () =>
      void restartState().then((state) => {
        dispatch({ type: 'held', held: state.held })
        if (state.go) installNow()
      })
    read()
    return onRestartChanged(read)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { engine, tookApp, applyApp, restartPastHold }
}

/** `markMs` is how long a result waits for the mark; tests pass 0. `disarmMs` is how long an arm stands. */
/**
 * The update engine: the desktop app's updater and every module's checkout — what was checked, what
 * is updating, what each update came to — held once for the page (`UpdatesProvider`) and read by the
 * Updates menu and by the module list, which draws each module's update in its own row. One source,
 * two views: the menu for the app and what moves the whole app, the list for each module.
 *
 * What it holds and how that moves is the pure reducer in `host/updatesEngine.ts`; this hook does the
 * I/O — checks, updates, restarts, timers — and says there what each came to.
 */
export function useUpdatesEngine({
  markMs = MARK_DRAWN_MS,
  disarmMs = DISARM_ANYWAY_AFTER_MS,
}: { markMs?: number; disarmMs?: number } = {}) {
  const [state, dispatch] = useReducer(updatesReducer, undefined, () => initialState(new Date()))
  const { check, open, phase, outcomes, notice, restarting, retryingIds, armed, armingId, asked, now, skipped, autoTrouble, held, app } = state
  const controller = useRef<AbortController | null>(null)
  const busy = useRef(false)
  /** The checkouts whose updates this page started and has not seen end: closing the panel leaves them running. */
  const updateIds = useRef<Set<string>>(new Set())
  /** The job in flight, so a press can stop a quiet check and wait it out. */
  const pending = useRef<Promise<void> | null>(null)
  const appVersion = useRef<string | null>(null)
  appVersion.current = app?.current ?? null
  const { engine, tookApp, applyApp, restartPastHold } = useAppUpdater(dispatch, app?.version ?? null)
  const { notes, moduleNotes, moved, setMoved, movedOpen, setMovedOpen, notesOpen, showModuleNotes } = useNotesDialogs()

  /* The setters the engine hands out, as React's: a value, or what to make of the one held. */
  const setOpen = useCallback((next: Next<boolean>) => dispatch({ type: 'openSet', open: next }), [])
  const setAsked = useCallback((next: Next<string | null>) => dispatch({ type: 'askedSet', asked: next }), [])

  /* The tooltip's "4 minutes ago" has to move while nobody is touching it. */
  useEffect(() => {
    const tick = setInterval(() => dispatch({ type: 'ticked', now: new Date() }), 30_000)
    return () => clearInterval(tick)
  }, [])

  const run = useCallback(
    async (loud: boolean): Promise<void> => {
      if (busy.current) {
        /* A press beats a quiet check that happens to be running: stop it and
           check out loud. A quiet check never interrupts anything. */
        if (!loud || !pending.current) return
        controller.current?.abort()
        await pending.current
      }
      busy.current = true
      let finish = () => {}
      pending.current = new Promise((resolve) => (finish = resolve))
      const abort = new AbortController()
      controller.current = abort
      dispatch({ type: 'checkStarted', loud })
      const since = Date.now()
      try {
        /* A press fetches; the automatic check only compares (`quiet`). */
        const found = await fetchUpdates(true, abort.signal, appVersion.current, !loud)
        if (loud) await drawn(since, abort.signal, markMs)
        dispatch({ type: 'checked', check: found })
      } catch (error) {
        if (abort.signal.aborted) {
          dispatch({ type: 'checkCancelled', loud })
        } else {
          if (loud) await drawn(since, abort.signal, markMs)
          dispatch({ type: 'checkFailed', at: new Date(), why: (error as Error).message })
        }
      } finally {
        busy.current = false
        controller.current = null
        pending.current = null
        finish()
        dispatch({ type: 'checkEnded', loud, now: new Date() })
      }
    },
    [markMs],
  )

  /* Quiet checks: soon after load, every half hour, and on coming back. */
  const lastAt = check?.checked.getTime() ?? 0
  const last = useRef(lastAt)
  last.current = lastAt
  useEffect(() => {
    const first = setTimeout(() => void run(false), FIRST_CHECK_AFTER_MS)
    const every = setInterval(() => void run(false), BACKGROUND_EVERY_MS)
    const onFocus = () => {
      if (Date.now() - last.current > ON_FOCUS_AFTER_MS) void run(false)
    }
    window.addEventListener('focus', onFocus)
    return () => {
      clearTimeout(first)
      clearInterval(every)
      window.removeEventListener('focus', onFocus)
    }
  }, [run])

  /**
   * Cancel is the only thing that stops an update: it asks the server, which
   * runs the update itself. Closing the panel or reloading the page does not.
   * A check is the page's own request, so Cancel and closing still end that.
   */
  const cancel = () => {
    for (const id of updateIds.current) void cancelUpdate(id).catch(() => {})
    controller.current?.abort()
  }

  /* An arm nobody followed comes down by itself. */
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => dispatch({ type: 'disarmed' }), Math.min(armed.forMs, disarmMs))
    return () => clearTimeout(timer)
  }, [armed, disarmMs])

  /** "Check now": the app's updater and every module, at once. */
  const checkAll = () => {
    void engine.current?.check().then(tookApp)
    void run(true)
  }

  const onOpenChange = (next: boolean) => {
    if (next) {
      dispatch({ type: 'opened' })
      /* Opening shows what is known. A check older than the focus threshold
         is refreshed out loud; a fresh one is not asked again, so opening the
         menu to press "Restart to update" does not first wait on git. */
      const due = shouldCheckOnOpen(Date.now(), last.current, engine.current ? app : null)
      if (due.modules) void run(true)
      if (due.app) void engine.current?.check().then(tookApp)
    } else {
      /* Closing cancels a check this page is waiting on, never an update: that
         is the server's, the header chip and the reopened panel show it, and
         only Cancel stops it. */
      if (updateIds.current.size === 0) controller.current?.abort()
      dispatch({ type: 'closed' })
    }
  }

  /* A press elsewhere whose remedy is an update (`openUpdates`): the panel
     opens and checks out loud, whatever the age of the last check — somebody
     has just been told to update something. */
  useEffect(() => {
    const onAsked = (event: Event) => {
      const module = askedModule(event)
      /* A module's update is in its row of the module list: that opens, on its Updates, at the module. */
      openModuleList({ module })
      dispatch({ type: 'askedFor', module })
      void run(true)
    }
    window.addEventListener(OPEN_UPDATES, onAsked)
    return () => window.removeEventListener(OPEN_UPDATES, onAsked)
  }, [run])

  /** Read the checkouts as they are, without asking GitHub. */
  const reread = useCallback(async () => {
    try {
      dispatch({ type: 'read', check: await fetchUpdates(false) })
    } catch {
      /* The next check says so. */
    }
  }, [])

  /** One checkout's update, start to end: it says what it came to, and never throws. */
  const updateOne = async (id: string, ids: string[], abort: AbortController, back: Readonly<Record<string, string>>): Promise<void> => {
    dispatch({ type: 'updateStarted', ids, id })
    updateIds.current.add(id)
    try {
      /* No signal: the request is only where the page reads the update's steps. */
      const done = await applyUpdate(
        id,
        undefined,
        (reached) => dispatch({ type: 'phaseReached', id, phase: reached }),
        Object.hasOwn(back, id) ? back[id] : undefined,
      )
      dispatch({ type: 'updateDone', id, done })
      const outcome = outcomeOf(id, done)
      if (id !== 'host') pokeWhatsNew(outcome.kind === 'updated' && !outcome.installFailed ? { updated: id } : { failed: id })
    } catch (error) {
      if (error instanceof LeftRunning) {
        /* Closed after the checkout had moved: the server finishes it, and
           what is true is read back from there. */
        void reread()
        if (id !== 'host') pokeWhatsNew({ updated: id })
        return
      }
      const why = abort.signal.aborted ? 'Cancelled — it was not changed.' : (error as Error).message
      dispatch({ type: 'updateFailed', id, why })
      if (id !== 'host') pokeWhatsNew({ failed: id })
    } finally {
      updateIds.current.delete(id)
      dispatch({ type: 'updateEnded', id })
    }
  }

  /** One or several checkouts, one after another; a cancel stops the rest. */
  const updateAll = async (readyIds: string[], unfetchedIds: string[] = [], back: Readonly<Record<string, string>> = {}) => {
    if (busy.current) return
    busy.current = true
    const abort = new AbortController()
    controller.current = abort
    dispatch({ type: 'updateAllStarted', fetching: unfetchedIds.length > 0 })
    let ids = readyIds
    if (unfetchedIds.length > 0) {
      /* Checkouts somebody edits are fetched only by a press: this is it, the same fetch as Check now. */
      try {
        const found = await fetchUpdates(true, abort.signal, appVersion.current)
        dispatch({ type: 'fetchedForUpdate', check: found })
        ids = idsToUpdate(found, readyIds, unfetchedIds)
      } catch (error) {
        if (!abort.signal.aborted) dispatch({ type: 'fetchForUpdateFailed', why: (error as Error).message })
      }
    }
    /* A few at a time: each is a different module, and most of an update is waiting on a network or a start. */
    /* The host's own checkout alone, after the modules: it may ask for a restart of everything. */
    const queue = ids.filter((id) => id !== 'host')
    const workers = Array.from({ length: Math.min(UPDATES_AT_ONCE, queue.length) }, async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        if (abort.signal.aborted) return
        await updateOne(id, ids, abort, back)
      }
    })
    await Promise.all(workers)
    if (ids.includes('host') && !abort.signal.aborted) await updateOne('host', ids, abort, back)
    busy.current = false
    controller.current = null
    dispatch({ type: 'updatesEnded', cancelled: abort.signal.aborted })
  }

  /* The host's automatic updates moved (one began, ended, or now waits): read
     again, without asking GitHub. */
  useEffect(() => onUpdatesChanged(() => void reread()), [reread])

  /** "Keep modules up to date automatically", from the top of the panel: the same setting as Settings › Modules. */
  const setAuto = async (on: boolean) => {
    dispatch({ type: 'autoSet', on })
    try {
      await postAutoUpdates(on)
    } catch (error) {
      dispatch({ type: 'autoFailed', why: (error as Error).message })
    }
    void reread()
  }

  /* An update this page is not running is still running on the server — it
     was started before a reload, or the panel was closed over it. Ask until it
     is done; this ends by itself. */
  const elsewhere = phase.kind !== 'updating' && check !== null && Object.keys(check.progress).length > 0
  useEffect(() => {
    if (!elsewhere) return
    const again = setInterval(() => void reread(), PROGRESS_EVERY_MS)
    return () => clearInterval(again)
  }, [elsewhere, reread])

  /** What a restart from a row came to, as that row's outcome. */
  const restartedTo = (id: string, failed: NotRestarted | null) => {
    dispatch({ type: 'restarted', id, failed })
    void reread()
  }

  const unreached = (error: unknown): NotRestarted => ({ why: (error as Error).message, detail: [] })

  /** Start a module again after an update it did not come back from. */
  const retry = async (id: string) => {
    dispatch({ type: 'restartStarted', id })
    restartedTo(id, await restartModule(id).catch(unreached))
  }

  /**
   * "Restart anyway" on a module that is kept. The first press arms: the
   * server says what it would stop and the row shows that. The second, while
   * that still stands, is the one that restarts.
   */
  const restartAnyway = async (id: string) => {
    if (armed?.id === id) {
      const token = armed.token
      dispatch({ type: 'restartStarted', id })
      restartedTo(id, await confirmRestartAnyway(id, token).catch(unreached))
      return
    }
    if (armingId !== null) return
    dispatch({ type: 'arming', id })
    const said = await armRestartAnyway(id).catch(unreached)
    /* Refused before anything was stopped: the server's sentence, in the row. */
    dispatch('armed' in said ? { type: 'armed', id, armed: said.armed } : { type: 'anywayRefused', id, said })
  }

  const restartApp = async () => {
    dispatch({ type: 'appRestarting' })
    const why = await requestRestart()
    /* On success there is nothing more to do here: the app stops this page
       and comes back with the new server. A refusal goes back to the list. */
    if (why) dispatch({ type: 'appRestartRefused', why })
  }

  /* Every install and update the host is running, step by step (`StepProgress`). */
  const steps = useJobSteps()
  const { pins, count, checkouts, updating, mine, told, appOne, shown, checking, label, attention, level, askedDrawn, ready, unfetchedOnes, everything, endsAll, appCalm, lastFailed, status } = derive(state)

  /**
   * What a press on the header does while it names a restart.
   *
   * The header button is the panel's trigger, and a control is what it says on
   * it: "Restart to update" applies the desktop app's update, and "Restart the
   * host" restarts a host whose own checkout moved — both take this page with
   * them. A host the app cannot restart is the one thing left: the panel is
   * opened and says to quit and reopen. No module is restarted from here; an
   * update does that itself.
   */
  const restartWaiting = async () => {
    setOpen(true)
    if (appOne?.state === 'ready') applyApp()
    else if (offersAppRestart(outcomes.host, check?.restartable ?? false)) await restartApp()
  }

  const updatesSeen = useUpdatesSeen(checkouts, dispatch)

  /* The row a press elsewhere asked for, once it is drawn: brought into view
     and given focus, so "Update <Module>" lands on that module's Update. */
  useEffect(() => {
    if (!askedDrawn || asked === null) return
    /* Drawn in the module list, which opens in the same moment: looked for once it is there. */
    const timer = setTimeout(() => {
      const row = document.querySelector<HTMLElement>(`[data-updates-id="${CSS.escape(asked)}"]`)
      row?.scrollIntoView?.({ block: 'nearest' })
      row?.focus({ preventScroll: true })
    }, 50)
    return () => clearTimeout(timer)
  }, [askedDrawn, asked])

  return { open, setOpen, onOpenChange, label, shown, restartWaiting, checking, updating, restarting, retryingIds, notesOpen, status, check, setAuto, autoTrouble, appOne, held, restartPastHold, applyApp, checkAll, notes, phase, cancel, notice, lastFailed, steps, attention, appCalm, now, outcomes, asked, setAsked, mine, pins, told, retry, armed, restartAnyway, restartApp, showModuleNotes, app, updateAll, level, setMoved, checkouts, ready, endsAll, skipped, everything, unfetchedOnes, moduleNotes, moved, movedOpen, setMovedOpen, count, run, updatesSeen }
}

export type UpdatesEngine = ReturnType<typeof useUpdatesEngine>
/** The page's one engine; a test hands the module list a stand-in through it. */
export const UpdatesContext = createContext<UpdatesEngine | null>(null)

/** The one update engine for everything under it: the bar's Updates menu and its module list. */
export function UpdatesProvider({ children, markMs, disarmMs }: { children: ReactNode; markMs?: number; disarmMs?: number }) {
  const engine = useUpdatesEngine({ ...(markMs !== undefined ? { markMs } : {}), ...(disarmMs !== undefined ? { disarmMs } : {}) })
  return <UpdatesContext.Provider value={engine}>{children}</UpdatesContext.Provider>
}

/** The page's update engine, or null outside an `UpdatesProvider`. */
export function useUpdates(): UpdatesEngine | null {
  return useContext(UpdatesContext)
}
