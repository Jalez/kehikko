import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ModuleListAsk } from '@/host/moduleList.ts'
import { ModuleUpdateDetail, ModuleUpdatesBar, ModuleVersionLine, changeSaid, updateKindOf, useUpdates, type UpdatesEngine } from './Updates.tsx'

import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { arrange, attention, rowsOf } from '@/host/moduleMenu.ts'
import { fetchOfficial, installOfficial, uninstallModule, staleLine, type ListStanding, type OfficialModule } from '@/host/official.ts'
import { adoptMine, fetchMine, installMine, removeMine, type MineList } from '@/host/myModules.ts'
import type { RegistryView } from '@/host/registry.ts'
import { setListedIcons } from './ModuleIcon.tsx'
import { RunsFrom, useDevelopment } from './Development.tsx'
import { AvailableRow, ModuleRow } from './ModuleRows.tsx'
import { MyModules, Rejected } from './MyModules.tsx'

/**
 * Kehikko modules: everything registered, whether or not it is on the canvas.
 *
 * ## What a row says
 *
 * What a person can do with it: the name, what it is in a sentence, and a
 * button to put it on this kehikko or take it off. Not how the host reached
 * its conclusion about it. Modules sleep when nothing needs them, so "not
 * running" is the ordinary state of most of this list, and it is said by the
 * dot alone — a sentence about it on every row made a wall of near-identical
 * warnings in which the one row that was really broken did not stand out.
 *
 * A sentence appears only for a module a person has to act on, and it ends
 * with the next step; `attention` in `host/moduleMenu.ts` decides which those
 * are. The address, the directory and the host's own reasoning are one press
 * away under "details", for whoever is debugging.
 *
 * ## How it is ordered
 *
 * What is on this kehikko first, then one section per category, taken from the
 * tags each module declares about itself — the host keeps no table of which
 * module is which. A box at the top narrows by name, summary and tag.
 *
 * ## What is not on this machine
 *
 * Modules on the official list that are not installed are on their shelves
 * too, under the registered ones and greyed, each with one button that clones,
 * installs and registers it — `server/modules/installs.ts`. A registered module that
 * is not on the list can be proposed for it from its details.
 *
 * The list is the one the app came with under the one published now
 * (`server/modules/officialSource.ts`), read again when this opens. A module it lists
 * that needs a newer app says so and has no button. When it could not be
 * refreshed, one muted line at the foot says which list this is — and nothing
 * else changes.
 *
 * ## My modules
 *
 * A module that is on no official list — a private repository, or one still
 * being written — is installed from its repository at the foot of the list
 * ("Install from repository…", `server/modules/myModules.ts`). The repository is read
 * with the person's own login and what it holds is shown before anything is
 * written. Such a module is filed on its shelf like any other and marked
 * "added by you", because Kehikot does not vouch for it; its details have
 * Remove. A checkout put under `installed/` by hand is offered there too, as
 * "Keep it as one of my modules".
 *
 * One row is `ModuleRows.tsx`, its details `ModuleDetails.tsx`, and the foot of the list `MyModules.tsx`.
 */
/** What the dialog needs of a module that may not be registered here. */
export interface IntroAbout {
  name: string
  icon?: string | null
  summary?: string | null
}

/** What a press elsewhere opened the list on (`openModuleList`): the list, at one module when it names one. */
export const ModuleListAsked = createContext<ModuleListAsk>({})

/**
 * A module placed from its row moves to the list's first section, as a new row without the button that was
 * pressed: the keyboard, when it was on that button, follows to the row's name rather than falling to the page.
 */
function useFollowedRow(onCanvas: ReadonlySet<string>, onPlace: (id: string) => void) {
  const list = useRef<HTMLDivElement>(null)
  const follow = useRef<string | null>(null)
  useLayoutEffect(() => {
    const id = follow.current
    if (id === null || !onCanvas.has(id)) return
    follow.current = null
    list.current?.querySelector<HTMLElement>(`[data-module-row="${CSS.escape(id)}"] [data-module-row-toggle]`)?.focus()
  }, [onCanvas])
  const place = (id: string, keyboard: boolean) => {
    follow.current = keyboard ? id : null
    onPlace(id)
  }
  return { list, place }
}

export function ModuleList({
  registry,
  onCanvas,
  onPlace,
  onUnplace,
  onLookAgain,
  onIntro,
  openAtFirst,
}: {
  registry: RegistryView | null
  onCanvas: Set<string>
  onPlace(id: string): void
  onUnplace(id: string): void
  /** Sweep the registry again: an install has just registered something. */
  onLookAgain?(): void
  /**
   * Open a module's introduction (protocol 2.57.0) — or its "How to use" when it has none, or the line
   * it says about itself — in the app's introduction dialog, with "Add to this kehikko". Given: a "?"
   * on every row, installed or not; the introduction is read without running the module.
   */
  onIntro?(id: string, about: IntroAbout): void
  /** The rows open when the menu opens; by default, the ones that need the person. A test opens them. */
  openAtFirst?: readonly string[] | 'all'
}) {
  const [query, setQuery] = useState('')
  /* One list of modules, as an editor's extensions view: every module, each update drawn in its module's
     row by the one engine (`Updates.tsx`), with Check now and Update all at the top of the list. */
  const asked = useContext(ModuleListAsked)
  const updates = useUpdates()
  const official = useOfficial(onLookAgain)
  /* Where each official module runs from (Kehikko development): said on its row when it matters. */
  const development = useDevelopment()
  /* Which rows are open: kept for as long as the menu is (the popover unmounts this on close), never stored.
     A module that needs the person opens with the list, so its sentence (what to do) is the first thing read. */
  const [opened, setOpened] = useState<ReadonlySet<string> | 'all'>(() =>
    openAtFirst === 'all'
      ? 'all'
      : new Set(openAtFirst ?? (registry?.presences ?? []).filter((presence) => attention(presence) !== null).map((presence) => presence.id)),
  )
  const isOpen = (id: string) => opened === 'all' || opened.has(id)
  const setRow = (id: string, to: boolean, every: readonly string[]) =>
    setOpened((was) => {
      const now = new Set(was === 'all' ? every : was)
      if (to) now.add(id)
      else now.delete(id)
      return now
    })

  const { list, place } = useFollowedRow(onCanvas, onPlace)
  /* A press elsewhere named a module ("Update <Module>"): its row is open when the list is. */
  useEffect(() => {
    if (asked.module) setOpened((was) => (was === 'all' ? was : new Set(was).add(asked.module!)))
  }, [asked])

  if (!registry) return <p className="text-muted-foreground p-4 text-sm">Reading the modules…</p>

  const { presences, sweep } = registry
  const rows = rowsOf(presences, onCanvas, official.list, official.mine?.modules ?? null)

  if (!rows.length) {
    return (
      <div className="space-y-2 p-4 text-sm">
        {/* Where it looked, said out loud. "No modules" and "no such directory"
            are two different things to be told and only one of them is fixed by
            starting a program. */}
        <p>No modules are registered.</p>
        <p className="text-muted-foreground text-xs">
          A registration is a file whose name is the module&rsquo;s id, saying where it answers. This host
          reads them from:
        </p>
        <p className="text-muted-foreground font-mono text-xs break-all">{sweep.dir}</p>
        <Rejected rejected={sweep.rejected} />
      </div>
    )
  }

  /* What a module works with — what it follows, narrows to, consumes and provides — is not in the
     row: it is in the "What <name> is" dialog (`worksWithSaid`), with the rest of the long words. */
  const sections = arrange(rows, query)
  const stale = staleLine(official.standing)
  const every = rows.map((row) => row.id)
  const toggle = (id: string) => setRow(id, !isOpen(id), every)

  /*
   * The keyboard: Up and Down move between rows, Right (or Enter, which presses the name) opens one
   * and Right again goes to its one thing to do, Left closes it and comes back to its name.
   */
  function onKeys(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, [role="alert"]')) return
    const row = target.closest<HTMLElement>('[data-module-row]')
    const id = row?.dataset.moduleRow
    if (!row || !id) return
    const name = row.querySelector<HTMLElement>('[data-module-row-toggle]')
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const names = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-module-row-toggle]')]
      const next = names[names.indexOf(name!) + (event.key === 'ArrowDown' ? 1 : -1)]
      event.preventDefault()
      next?.focus()
    } else if (event.key === 'ArrowRight' && target === name) {
      event.preventDefault()
      if (!isOpen(id)) setRow(id, true, every)
      else row.querySelector<HTMLElement>('[data-row-primary]')?.focus()
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setRow(id, false, every)
      name?.focus()
    }
  }

  return (
    <div ref={list} className="flex max-h-[70vh] min-w-0 flex-col" data-module-list="">
      <div className="space-y-2 border-b p-3">
        <h2 className="text-sm font-medium">Kehikko modules</h2>
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by name, what it does, category or scope"
          aria-label="search modules"
          className="h-7 text-xs"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return
            const first = event.currentTarget.closest('[data-module-list]')?.querySelector<HTMLElement>('[data-module-row-toggle]')
            if (!first) return
            event.preventDefault()
            first.focus()
          }}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto" onKeyDown={onKeys}>
        {/* Where the official list would begin: said once, in a sentence, so a short list is not a mystery. */}
        {stale ? <p className="text-muted-foreground border-b px-3 py-2 text-[11px] leading-relaxed">{stale}</p> : null}
        {/* What the last Uninstall removed, the space it freed, and what it left and why: said until read. */}
        {official.uninstalled ? (
          <div role="status" className="bg-muted/30 border-b px-3 py-2 text-[11px] leading-relaxed" data-uninstalled="">
            <p>{official.uninstalled}</p>
            <button type="button" className="text-muted-foreground mt-1 underline" onClick={official.readUninstalled}>
              OK
            </button>
          </div>
        ) : null}
        {updates ? <ModuleUpdatesBar engine={updates} /> : null}
        {sections.length ? (
          sections.map((section) => (
            <section key={section.heading} aria-label={section.heading}>
              <h3 className="bg-muted/40 text-muted-foreground px-3 py-1 text-[11px] font-medium tracking-wide uppercase">
                {section.heading}
              </h3>
              <ul className="divide-y">
                {section.rows.map((row) =>
                  row.kind === 'available' ? (
                    <AvailableRow
                      key={row.id}
                      row={row}
                      open={isOpen(row.id)}
                      onToggle={() => toggle(row.id)}
                      onInstall={() => (row.entry.mine ? official.installMine(row.id) : official.install(row.id))}
                      onRemove={row.entry.mine ? () => official.remove(row.id) : undefined}
                      refused={official.refused.get(row.id) ?? null}
                      onIntro={onIntro ? () => onIntro(row.id, { name: row.name, icon: row.entry.icon ?? null, summary: row.summary }) : undefined}
                    />
                  ) : (
                    <Fragment key={row.id}>
                    <ModuleRow
                      row={row}
                      open={isOpen(row.id)}
                      onToggle={() => toggle(row.id)}
                      onPlace={(keyboard) => place(row.id, keyboard)}
                      onUnplace={() => onUnplace(row.id)}
                      onRemove={row.mine ? () => official.remove(row.id) : undefined}
                      onUninstall={(projects) => official.uninstall(row.id, projects)}
                      refused={official.refused.get(row.id) ?? null}
                      onIntro={onIntro ? () => onIntro(row.id, { name: row.name, summary: row.summary }) : undefined}
                      update={updates ? <InlineUpdate engine={updates} id={row.id} /> : null}
                      runs={
                        <>
                          {updates ? <ModuleVersionLine engine={updates} id={row.id} /> : null}
                          {development.state ? (
                            <RunsFrom
                              one={development.state.modules.find((one) => one.id === row.id)}
                              on={development.state.on}
                              home={development.state.home}
                              change={development.change}
                            />
                          ) : null}
                        </>
                      }
                    />
                    {updates ? <UpdateUnderRow engine={updates} id={row.id} /> : null}
                    </Fragment>
                  ),
                )}
              </ul>
            </section>
          ))
        ) : (
          <p className="text-muted-foreground p-4 text-sm">No module matches &ldquo;{query.trim()}&rdquo;.</p>
        )}
        {official.mine ? (
          <MyModules
            mine={official.mine}
            onAdded={official.again}
            onAdopt={official.adopt}
            refused={official.refused}
          />
        ) : null}
        <div className="space-y-2 border-t p-3">
          <p className="text-muted-foreground font-mono text-[11px] break-all">{sweep.dir}</p>
          <Rejected rejected={sweep.rejected} />
        </div>
      </div>
    </div>
  )
}

/**
 * The official list, kept while the menu is open.
 *
 * Read when the menu opens and again every second and a half while something
 * is installing — the one time the answer changes without anybody pressing
 * anything. When a module that was not installed becomes installed, the
 * registry is swept, so its row turns into an ordinary one with an add button.
 *
 * A host from before the list answers 404, and then there is no list: nothing
 * extra is drawn and nothing is offered.
 */
const INSTALL_POLL_MS = 1500

function useOfficial(onInstalled?: () => void) {
  const [list, setList] = useState<OfficialModule[] | null>(null)
  const [mine, setMine] = useState<MineList | null>(null)
  const [standing, setStanding] = useState<ListStanding | null>(null)
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(new Map())
  /** What the last Uninstall did, in words, until the person has read it. */
  const [uninstalled, setUninstalled] = useState<string | null>(null)
  const [asked, setAsked] = useState(0)
  const installed = useRef<Set<string> | null>(null)
  const told = useRef(onInstalled)
  told.current = onInstalled

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    void Promise.all([fetchOfficial(), fetchMine().catch(() => null)])
      .then(([{ modules: got, standing: how }, ours]) => {
        if (!alive) return
        setStanding(how)
        const every = [...got, ...(ours?.modules ?? [])]
        const now = new Set(every.filter((one) => one.installed).map((one) => one.id))
        const before = installed.current
        installed.current = now
        /* Something became installed, or stopped being (a Remove): the registry is swept again. */
        if (before && ([...now].some((id) => !before.has(id)) || [...before].some((id) => !now.has(id)))) told.current?.()
        setList(got)
        setMine(ours)
        setListedIcons(every)
        if (every.some((one) => one.install?.state === 'installing')) timer = setTimeout(() => setAsked((n) => n + 1), INSTALL_POLL_MS)
      })
      .catch(() => {
        if (alive) setList(null)
      })
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [asked])

  /** A press: its earlier refusal cleared, the server asked, and the list read again whatever it said. */
  function press(id: string, ask: () => Promise<void>) {
    setRefused((was) => new Map([...was].filter(([one]) => one !== id)))
    void ask()
      .catch((error: unknown) => setRefused((was) => new Map(was).set(id, (error as Error).message)))
      .finally(() => setAsked((n) => n + 1))
  }

  return {
    list,
    mine,
    standing,
    refused,
    install: (id: string) => press(id, () => installOfficial(id)),
    installMine: (id: string) => press(id, () => installMine(id)),
    remove: (id: string) => press(id, () => removeMine(id)),
    uninstall: (id: string, projects: boolean) =>
      press(id, async () => {
        setUninstalled(await uninstallModule(id, projects))
        told.current?.()
      }),
    uninstalled,
    readUninstalled: () => setUninstalled(null),
    adopt: (id: string) => press(id, () => adoptMine(id)),
    again: () => setAsked((n) => n + 1),
  }
}

/**
 * A module's update on its row: Update when it is only that (one press, the same as on the full update
 * row), Updating… while it runs. What more there is to read or decide — a failure, a kept module, a pin,
 * a release that needs a newer Kehikot — is the whole update row under it (`UpdateUnderRow`).
 */
function InlineUpdate({ engine, id }: { engine: UpdatesEngine; id: string }) {
  if (!engine.attention.some((it) => it.id === id)) return null
  if (engine.updating && engine.mine(id)) return <span className="text-muted-foreground text-[11px]" data-inline-update="running">Updating…</span>
  if (updateKindOf(engine, id) !== 'plain') return null
  return (
    <Button size="sm" className="h-5 px-1.5 text-[11px]" data-inline-update="ready" data-updates-id={id} disabled={engine.updating !== null} onClick={() => void engine.updateAll([id])}>
      Update
    </Button>
  )
}

/** Under a module's row: the version change of a plain update, or the whole update row when there is more to say. */
function UpdateUnderRow({ engine, id }: { engine: UpdatesEngine; id: string }) {
  const kind = updateKindOf(engine, id)
  if (!kind) return null
  if (kind === 'detail') {
    return (
      <li className="px-3 pb-2 !border-t-0" data-inline-update-detail="">
        <ModuleUpdateDetail engine={engine} id={id} />
      </li>
    )
  }
  const said = changeSaid(engine, id)
  return said ? (
    <li className="text-muted-foreground px-3 pb-1.5 text-[11px] !border-t-0" data-inline-update-change="">
      {said}
    </li>
  ) : null
}
