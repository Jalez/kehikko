import { memo, type ReactNode } from 'react'
import { CloudDownload, ScrollText } from 'lucide-react'

import { Button } from '@/components/ui/button.tsx'
import { Label } from '@/components/ui/label.tsx'
import { Switch } from '@/components/ui/switch.tsx'
import { useHeldBehindMenus } from '@/lib/menus'
import { AUTO_UPDATES, changelogLabel, doneSaid, type AutoTold } from '@/shared/autoUpdates.ts'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx'
import { ago, isCheckout, type Checkout } from '@/host/updates.ts'
import { moduleRow, rowPresses, rowShows } from '@/host/updateModel.ts'
import { openModuleList } from '@/host/moduleList.ts'
import { KehikkoMark } from './Mark.tsx'
import { ModuleIcon } from './ModuleIcon.tsx'
import { MovedNotesDialog } from './ReleaseNotes.tsx'
import { APP_NAME, APP_REPO, tagFor } from '@/host/releaseNotes.ts'
import { openWhatsNew } from '@/host/whatsNewClient.ts'
import { StepList } from './StepProgress.tsx'
import { IconButton } from './IconButton.tsx'
import { UpdatesProvider, useUpdates, type UpdatesEngine } from './useUpdatesEngine.tsx'
import { AppRow, RestartNow, UpdateAllButton, UpdateRows } from './UpdateRow.tsx'
import { backTo, FoldAnchor, type FoldedAt } from './foldAnchor.tsx'

/* The engine (`useUpdatesEngine.tsx`), one update row (`UpdateRow.tsx`) and each module's update in the
   module list (`ModuleUpdates.tsx`) are beside this file, and kept importable from here. */
export { DISARM_ANYWAY_AFTER_MS, MARK_DRAWN_MS, UPDATES_AT_ONCE, UpdatesContext, UpdatesProvider, useUpdates, useUpdatesEngine, type UpdatesEngine } from './useUpdatesEngine.tsx'
export { AppRow, UpdateRows } from './UpdateRow.tsx'
export { changeSaid, ModuleUpdateDetail, ModuleUpdatesBar, ModuleVersionLine, updateKindOf } from './ModuleUpdates.tsx'

/**
 * One update system: the desktop app itself and every module, in one menu and
 * one header indicator.
 *
 * ## The app and the modules, together
 *
 * Inside the desktop app the shell's updater (kehikko-desktop#8) checks,
 * downloads and verifies new versions of the app on its own; this page is its
 * only UI (`host/appUpdate.ts`). Its status and the module checkouts are read
 * into the same rows with the same states (`host/updateModel.ts`), so the menu
 * lists "Kehikot app" first and then the modules, "Check now" checks both, and
 * the header shows one line about all of it — "Downloading Kehikot 0.1.2 · 45%",
 * "Restart to update", "3 updates" — or only the quiet icon when there is
 * nothing to say. Outside the app (a browser tab, a dev host) there is no app
 * row at all. The app row moves live from the shell's push; the module rows
 * move with the checks below.
 *
 * ## Who restarts what
 *
 * Updating a module restarts it when that is needed, as part of the update:
 * the server decides from what changed (`server/modules/restart.ts`) and does it, and
 * the row moves through "Updating…", "Installing what changed…" and
 * "Restarting…" to "Updated and restarted". No row asks for a restart
 * of a module. "Restart to update" is the desktop app's own update and nothing
 * else; the host's own checkout, which only a development host has, says
 * "Restart the host".
 *
 * Nothing about that is kept only in this page. An update still running and a
 * module the host could not restart both come back from the server with every
 * check (`Check.progress`, `Check.stale`), so a reload mid-update shows the
 * same row.
 *
 * ## A module that is kept
 *
 * A module whose registration says `keep` is never stopped by the host on its
 * own, so its restart is refused and its row says so. That row has a second
 * button, "Restart anyway", and it takes two presses (the arm `Clearing.tsx`
 * argues for, and for its reasons: no modal, no browser dialog). The first
 * asks the server what it would stop; the row then says that, and what ends
 * with it, in the server's words. The second, on the same button, does it.
 * An arm left alone comes down by itself after `DISARM_ANYWAY_AFTER_MS`, and
 * when the panel closes. `server/modules/anyway.ts` has the rest.
 *
 * ## Whether what this app runs is behind GitHub, and catching it up
 *
 * An installed module runs its releases (`server/modules/moduleReleases.ts`), so its
 * row says releases, not commits: "Journeys 1.5.0 → 1.6.0", "up to date ·
 * 1.6.0", "following main · no releases yet" (no release yet: it follows
 * `main` and its row counts commits as before) or "running main ahead of
 * 1.6.0". "What's new" beside it opens the notes of every release since the
 * one it runs, newest first (`ModuleNotesDialog`). Update moves it to the
 * newer release, with the same restart rules as a fast-forward.
 *
 * ## Two ways a check happens
 *
 * Quietly, in the background: shortly after the page loads, every half hour,
 * and when the window comes back into focus after ten minutes away. A quiet
 * check only moves the dot on the button and the time in its tooltip.
 *
 * Out loud, when the menu opens on a check older than ten minutes, or on
 * "Check now": the panel checks at once, with the kehikko mark drawing itself while it
 * waits, and then shows — in the same panel, which never gives way to a second
 * one — what is behind and what can be done about it. Everything slow in it —
 * the check and each update — can be cancelled, and Cancel closes the request,
 * which stops the git the server was running for it. `server/modules/updates.ts` says
 * what a cancel can and cannot undo. Closing the panel cancels a check, but never an
 * update: the server runs that to its end, the header chip says "Updating…"
 * and the reopened panel shows it. Cancel (`POST /host/updates/cancel`) is the only way to stop one.
 *
 * ## What the panel lists
 *
 * Only what needs a person (`needsAttention` in `host/updates.ts`): behind,
 * unreadable, unreachable, or just acted on. The level rest is one quiet line,
 * "N others up to date", which can be opened; and when nothing needs anyone the
 * panel says so in one calm sentence instead of a list of fifteen "up to date"s.
 *
 * ## What the tooltip says
 *
 * When the last check was, because "is this up to date" is only as good as
 * when somebody last looked — and what it found.
 */

/** The Updates menu: the page's engine when there is one, else one of its own (a test that draws it alone). */
function UpdatesNow({ markMs, disarmMs, folded }: { markMs?: number; disarmMs?: number; folded?: FoldedAt } = {}) {
  const shared = useUpdates()
  if (shared) return <UpdatesMenu engine={shared} folded={folded} />
  return (
    <UpdatesProvider {...(markMs !== undefined ? { markMs } : {})} {...(disarmMs !== undefined ? { disarmMs } : {})}>
      <UpdatesFromContext />
    </UpdatesProvider>
  )
}

function UpdatesFromContext() {
  return <UpdatesMenu engine={useUpdates()!} />
}

/**
 * `folded`: the window is narrow and the bar's "⋯" holds Updates (`host/barFold.ts`): no button here, the panel
 * opens from the "⋯" row, placed under the "⋯", and gives the keyboard back to it.
 */
function UpdatesMenu({ engine, folded }: { engine: UpdatesEngine; folded?: FoldedAt | undefined }) {
  const { open, onOpenChange, restarting, notesOpen, status, check, setAuto, autoTrouble, appOne, held, restartPastHold, applyApp, checkAll, notes, phase, cancel, moved, movedOpen, setMovedOpen } = engine
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {folded ? <FoldAnchor /> : <UpdatesTrigger engine={engine} />}

      <PopoverContent
        align="end"
        side="bottom"
        aria-label="Updates"
        {...(folded ? { onCloseAutoFocus: backTo(folded) } : {})}
        className="updates-panel flex max-h-[min(36rem,var(--radix-popover-content-available-height))] w-[22rem] flex-col p-0"
        /* The release-notes dialog is outside this panel: the panel stays
           open behind it, so focus has its button to come back to. */
        onFocusOutside={(event) => {
          if (notesOpen) event.preventDefault()
        }}
        onInteractOutside={(event) => {
          if (notesOpen) event.preventDefault()
        }}
      >
        <div className="border-b px-3 py-2">
          <p className="text-sm font-medium">Updates</p>
          <p className="text-muted-foreground text-xs" data-testid="updates-status">
            {status}
          </p>
          {check?.auto ? <AutoToggle on={check.auto.on} onChange={(on) => void setAuto(on)} trouble={autoTrouble} /> : null}
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-3">
          {appOne && !restarting ? (
            <AppRow
              row={appOne}
              held={held}
              onRestartNow={restartPastHold}
              onApply={applyApp}
              onRetry={checkAll}
              onNotes={(version, opener) =>
                notes.show({ repo: APP_REPO, tag: tagFor(version), name: APP_NAME, version, opener })
              }
            />
          ) : null}
          {restarting || phase.kind === 'checking' ? <PanelWorking restarting={restarting} onCancel={cancel} /> : <PanelResults engine={engine} />}
        </div>
        {notes.dialog}
        {/* A module's "What's new" is opened from its row in the module list, which draws that dialog. */}
        {moved ? (
          <MovedNotesDialog key={`${moved.one.id}-${moved.one.at}`} repo={moved.repo} name={moved.one.name} from={moved.one.from} to={moved.one.to} open={movedOpen} onOpenChange={setMovedOpen} opener={moved.opener} />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

/**
 * The header's Updates button: the quiet icon, or one line about everything — and while it names a restart, the restart.
 * A check that ends while another menu is open is said once that menu closes: the words widen the button, and the bar
 * beside it moved.
 */
function UpdatesTrigger({ engine }: { engine: UpdatesEngine }) {
  const { open, label, restartWaiting, checking, updating, restarting, retryingIds } = engine
  const shown = useHeldBehindMenus(engine.shown, open)
  return (
    <PopoverTrigger
      asChild
      onClick={(event) => {
        /* While it names a restart it restarts; see `restartWaiting`.
           Prevented, so the same press does not also toggle the panel. */
        if (shown?.tone !== 'action') return
        event.preventDefault()
        void restartWaiting()
      }}
    >
      <IconButton
        size={shown ? 'sm' : 'icon'}
        label={shown ? `updates — ${shown.label}` : 'check for updates'}
        about={label}
        align="end"
        data-busy={checking || updating !== null || restarting || retryingIds.length > 0}
        data-testid="updates-indicator"
        data-tour="updates"
        data-tone={shown?.tone ?? 'none'}
        className={triggerClass(shown, open)}
      >
        <CloudDownload
          className={`size-3 ${checking || updating || restarting || shown?.tone === 'busy' ? 'animate-pulse' : ''}`}
        />
        {shown ? <span className="tabular-nums">{shown.label}</span> : null}
      </IconButton>
    </PopoverTrigger>
  )
}

/** The button's look: a line in its tone's colour, or the quiet icon. */
function triggerClass(shown: UpdatesEngine['shown'], open: boolean): string {
  if (!shown) return `size-6 ${open ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'}`
  const tone = shown.tone === 'error' ? 'text-destructive' : shown.tone === 'info' ? 'text-muted-foreground hover:text-foreground' : 'text-foreground'
  return `h-6 gap-1 px-1.5 text-xs font-normal ${tone}`
}

/** A check, or the app restarting: the kehikko mark drawing itself, with Cancel for a check. */
function PanelWorking({ restarting, onCancel }: { restarting: boolean; onCancel(): void }) {
  return (
    <div className="flex flex-col items-center gap-3 py-4" data-testid="updates-working">
      <KehikkoMark key={restarting ? 'r' : 'c'} working className="text-foreground size-12" />
      <p className="text-muted-foreground text-center text-xs">
        {restarting
          ? 'The window closes and Kehikot opens again in a moment, on the same kehikko.'
          : 'Fetching from each repository — a few seconds per repository.'}
      </p>
      {restarting ? null : (
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onCancel}>
          Cancel
        </Button>
      )}
    </div>
  )
}

/** What the last check found: what was said, the host's own row, the modules to see, what updated itself, and the actions. */
function PanelResults({ engine }: { engine: UpdatesEngine }) {
  const { onOpenChange, check, notice, lastFailed, steps, attention, appCalm, now, updating, checkAll, setMoved, checkouts } = engine
  return (
    <div className="flex flex-col gap-2" data-testid="updates-results">
      {notice ? <p className="text-muted-foreground text-xs">{notice}</p> : null}
      {lastFailed ? <p className="text-destructive text-xs">{lastFailed.why}</p> : null}
      {/* Installs and updates with no row of their own here (an install, an automatic update): each with its step. */}
      <StepList jobs={Object.values(steps).filter((job) => !attention.some((one) => one.id === job.id))} />

      {check && !lastFailed && attention.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-3 text-center" data-testid="updates-calm">
          <KehikkoMark working={false} className="text-muted-foreground size-12" />
          <p className="text-sm">{appCalm ? 'Everything is up to date' : 'Every module is up to date'}</p>
          <p className="text-muted-foreground text-xs">
            Last checked {ago(check.checked, now)} (
            {check.checked.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})
          </p>
        </div>
      ) : null}

      {/* The host's own checkout (a development host) stays here: it is the app's, not a module's. */}
      <UpdateRows engine={engine} only={(id) => id === 'host'} />
      {/* Each module's update is in its own row of the module list ("Kehikko modules"): said here, with Show. */}
      <ModulesToUpdate engine={engine} onShow={() => onOpenChange(false)} />

      {check?.auto?.updated.length ? <UpdatedAutomatically updated={check.auto.updated} now={now} onNotes={(one, opener) => setMoved({ one, repo: repoOf(checkouts, one.id), opener })} restartOf={(id) => <RestartToRun engine={engine} id={id} />} /> : null}

      <div className="flex items-center justify-between gap-2 pt-1">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-xs"
          disabled={updating !== null}
          onClick={checkAll}
        >
          Check now
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-foreground mr-auto h-7 text-xs"
          data-testid="updates-whats-new"
          disabled={updating !== null}
          onClick={() => {
            onOpenChange(false)
            setTimeout(openWhatsNew, 0)
          }}
        >
          What’s new
        </Button>
        <UpdateAllButton engine={engine} />
      </div>
    </div>
  )
}

/** The modules with an update to see, as the Updates menu says them: names, and Show to open them in the module list. */
function ModulesToUpdate({ engine, onShow }: { engine: UpdatesEngine; onShow(): void }) {
  const modules = engine.attention.filter((one) => one.id !== 'host')
  if (!modules.length) return null
  const names = modules.map((one) => one.name)
  const said = names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
  return (
    <div className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs" data-testid="updates-modules">
      <span className="min-w-0 flex-1">
        {modules.length === 1 ? '1 module' : `${modules.length} modules`}: {said}
      </span>
      <Button
        variant="outline"
        size="sm"
        className="h-6 px-2 text-xs"
        onClick={() => {
          onShow()
          setTimeout(() => openModuleList(), 0)
        }}
      >
        Show
      </Button>
    </div>
  )
}

/**
 * "Keep modules up to date automatically", at the top of the panel: the same
 * machine-wide setting as Settings › Modules. Off is exactly the panel as it
 * was before the switch: every update waits for a press.
 */
export function AutoToggle({ on, onChange, trouble = null }: { on: boolean; onChange(on: boolean): void; trouble?: string | null }) {
  return (
    <div className="pt-2" data-testid="updates-auto">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="updates-auto-switch" className="text-xs font-normal">
          {AUTO_UPDATES.short}
        </Label>
        <Switch id="updates-auto-switch" checked={on} onCheckedChange={onChange} aria-label={AUTO_UPDATES.label} data-testid="updates-auto-switch" />
      </div>
      {trouble ? <p className="text-destructive pt-1 text-xs">{trouble}</p> : null}
    </div>
  )
}

/** The updates the switch made since the host started, newest first: "Journeys 1.5.0 → 1.6.0 · 4 minutes ago". */
export function UpdatedAutomatically({
  updated,
  now,
  onNotes,
  restartOf,
}: {
  updated: AutoTold['updated']
  now: Date
  onNotes?(one: AutoTold['updated'][number], opener: HTMLElement): void
  /** What the row says and offers while the module still runs the version before (`RestartToRun`). */
  restartOf?(id: string): ReactNode
}) {
  return (
    <section aria-label="Updated automatically" className="rounded-md border px-3 py-2 text-xs" data-testid="updates-auto-updated">
      <p className="text-muted-foreground pb-1">Updated automatically</p>
      <ul className="space-y-0.5">
        {updated.map((one, at) => (
          <li key={`${one.id}-${one.at}`} className="flex flex-wrap items-center gap-x-2" data-testid="updates-auto-row" data-module={one.id}>
            <ModuleIcon id={one.id} name={one.name} className="text-muted-foreground size-3" />
            <span className="min-w-0 flex-1 truncate">{doneSaid(one)}</span>
            {one.major ? (
              <span className="shrink-0 text-[11px] text-amber-800 dark:text-amber-300" data-major>
                major update
              </span>
            ) : null}
            {one.back ? (
              <span className="text-muted-foreground shrink-0 text-[11px]" data-back title="The release it was on needs a newer Kehikot">
                works with this Kehikot
              </span>
            ) : null}
            <span className="text-muted-foreground shrink-0 text-[11px]">{ago(new Date(one.at), now)}</span>
            <ChangelogButton name={one.name} disabled={!one.to || !onNotes} onShow={(opener) => onNotes?.(one, opener)} />
            {/* Newest first: what a module runs now is about its newest row alone. */}
            {updated.findIndex((other) => other.id === one.id) === at ? restartOf?.(one.id) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * An update that went in while its module kept running the version before: that it needs a restart, and
 * the restart — the same press its row in the module list offers (`rowPresses`). Read from what is true
 * now, so it goes once the module runs the new version. Nothing for a module that does.
 */
function RestartToRun({ engine, id }: { engine: UpdatesEngine; id: string }) {
  const { checkouts, outcomes, told, pins, retryingIds, armed, retry, restartAnyway } = engine
  const reading = checkouts.find((one) => one.id === id)
  const said = Object.hasOwn(told, id) ? told[id] : undefined
  if (!reading || !isCheckout(reading) || !(said?.stale || said?.older)) return null
  const retrying = retryingIds.includes(id)
  const row = moduleRow(reading, outcomes[id], null, Object.hasOwn(pins, id) ? pins[id] : undefined, said)
  const presses = rowPresses(row, rowShows(row, outcomes[id], reading), outcomes[id])
  const held = armed?.id === id ? armed.sentence : null
  if (!retrying && !presses.includes('retry') && !presses.includes('anyway')) return null
  return (
    <div className="flex basis-full flex-wrap items-center gap-x-2 pl-5" data-testid="updates-auto-needs-restart">
      <span className="text-foreground min-w-0 flex-1">{retrying ? 'Restarting…' : (held ?? 'It needs a restart to run the new version.')}</span>
      {retrying ? null : presses.includes('anyway') ? (
        <RestartNow row={row} armed={held} onAnyway={() => void restartAnyway(id)} />
      ) : (
        <Button variant="outline" size="sm" className="h-6 px-2 text-xs" data-testid="updates-auto-restart" onClick={() => void retry(id)}>
          Restart
        </Button>
      )}
    </div>
  )
}

/** Where a module's releases are published, from its checkout. */
function repoOf(checkouts: readonly (Checkout | { id: string })[], id: string): string | null {
  const one = checkouts.find((c) => c.id === id)
  return one && 'release' in one ? (one.release?.repo ?? null) : null
}

/** The row's changelog icon: a scroll, "What changed in <name>", its tooltip and name alike. Shows notes and nothing else. */
function ChangelogButton({ name, disabled, onShow }: { name: string; disabled: boolean; onShow(opener: HTMLElement): void }) {
  const label = changelogLabel(name)
  return (
    /* Focus handed back as the notes close does not raise the label (`data-quiet-focus`, which `Hint` reads). */
    <IconButton
      look="bare"
      label={label}
      disabled={disabled}
      data-testid="updates-auto-changelog"
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onShow(event.currentTarget)
      }}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring relative inline-flex size-4 shrink-0 cursor-default items-center justify-center rounded-sm outline-none after:absolute after:-inset-1 after:content-[''] focus-visible:ring-2 disabled:opacity-40"
    >
      <ScrollText className="size-3" />
    </IconButton>
  )
}

/* The engine's words, kept importable from here (`host/updatesEngine.ts` has them). */
export { summaryOf, tooltipFor, updatingStatus } from '@/host/updatesEngine.ts'

/* Drawn again only when its own props change, not on every render of the page around it (`dev/perf/renders.mjs`). */
export const Updates = memo(UpdatesNow)
