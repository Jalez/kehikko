import { isValidElement, useEffect, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'

import { Badge } from '@/components/ui/badge.tsx'
import { Button } from '@/components/ui/button.tsx'
import { StepProgress, useJob } from './StepProgress.tsx'
import { protocolDetailSaid } from '@/shared/worksWith.ts'
import { attention, deprecatedSaid, firstSentence, HERE, projectsBoxSaid, uninstallSaid, type Available, type Registered } from '@/host/moduleMenu.ts'
import { uninstallPreview, type UninstallPreview } from '@/host/official.ts'
import { repoSaid } from '@/host/myModules.ts'
import { ConditionDot, RunDot } from './Conditions.tsx'
import { askStart, askStop, lookOf, runControl, START_LABEL, STOP_LABEL } from '@/host/runState.ts'
import { ModuleIcon } from './ModuleIcon.tsx'
import { GitSaid } from './GitSaid.tsx'
import { Hint } from './Hint.tsx'
import { IntroButton } from './IntroButton.tsx'
import { openModuleSettings } from '@/host/openSettings.ts'
import { settingsOf } from '@/shared/moduleSettings.ts'
import { Details, RemoveMine } from './ModuleDetails.tsx'
import { UpdatedBadge, type JustUpdated } from './ModuleUpdateUnder.tsx'

/* One row of the module list (`Modules.tsx`): a registered module, or an official one not on this machine. */

/**
 * One row, folded or open. Folded it is one line: the dot, the icon, the NAME — which wraps before it
 * is ever cut, and never gives way to anything beside it — and at most one short status at the end,
 * then the "?". Badges follow the name one by one, "What's new" (just updated) first, each wrapping under it only
 * when it does not fit beside it. Opened (a click on the name, Right or
 * Enter) it says one sentence, the one thing to do, how far an install has got, and at the foot
 * Remove and Uninstall side by side. Everything longer — what it is, its introduction, how to use
 * it, what it works with, its version — is in the "What <name> is" dialog the "?" opens.
 *
 * Every row has a border, transparent; a row with an update waiting (`offered`) draws it in the
 * info colour, and a row just updated (`updated`) in the success colour, so the row is the same size
 * every way and nothing moves when an update arrives or goes. Each says it in words on its first
 * line — the Update button, the "What's new" badge: the border is never the only signal.
 */
function RowShell({
  id,
  name,
  open,
  onToggle,
  dot,
  icon,
  status,
  badges,
  onIntro,
  children,
  progress = null,
  under = null,
  muted = false,
  offered = false,
  updated = false,
}: {
  id: string
  name: string
  open: boolean
  onToggle(): void
  dot: ReactNode
  icon: ReactNode
  status: ReactNode
  badges: ReactNode[]
  onIntro?(): void
  children: ReactNode
  /** An install or update on its way: inside this row, under its name, folded or open. */
  progress?: ReactNode
  /** Its update and what it brings: inside this row's item, under its name, folded or open — never a sibling item. */
  under?: ReactNode
  muted?: boolean
  /** An update is waiting for its press: the row's border in the info colour. */
  offered?: boolean
  /** It was just updated: the row's border in the success colour, beside its "What's new" badge. */
  updated?: boolean
}) {
  const body = `module-row-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`
  const shown = badges.filter(Boolean)
  return (
    <li data-module-row={id} data-open={open ? '' : undefined} data-offered={offered ? '' : undefined} data-updated={updated && !offered ? '' : undefined} className="p-0.5">
      {/* The border is on a box inside the item: the item's own top border is the list's divider. */}
      <div data-module-row-box="" className={`rounded-md border px-1.5 py-1 ${offered ? 'border-info' : updated ? 'border-success' : 'border-transparent'}`}>
        {/* The name's line keeps at least 9rem: where the status, the Update button and the "?" would
            leave it less, they go under it together, at the right, and it is the status word that is cut
            if even that line is too narrow — never the name, which is not squeezed to a letter a line. */}
        <div className="flex flex-wrap items-start gap-x-1.5">
          {/* The name and its badges flow as one line, and so does each badge: a badge comes after the
              name when it fits and wraps under it when it does not, one at a time, so "What's new" (the first)
              stays beside the name while there is room for it even when the others do not fit. The name is
              a flex item that wraps its own words, so it is never cut for the badges: it is the badges that move. */}
          <div data-module-line="" className="flex min-w-36 flex-1 flex-wrap items-start gap-x-1.5 gap-y-0.5">
            <button
              type="button"
              data-module-row-toggle=""
              aria-expanded={open}
              aria-controls={open ? body : undefined}
              onClick={onToggle}
              className="hover:bg-muted/50 focus-visible:ring-ring/50 flex max-w-full min-w-0 items-start gap-1.5 rounded px-1 py-0.5 text-left outline-none focus-visible:ring-2"
            >
              <ChevronRight className={`text-muted-foreground mt-1 size-3 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
              <span className="mt-1.5 flex shrink-0">{dot}</span>
              <span className={`mt-0.5 flex shrink-0 ${muted ? 'opacity-70' : ''}`}>{icon}</span>
              {/* The name gets the room: it wraps, and is never truncated for the status or the badges beside it. */}
              <span data-module-name="" className={`min-w-0 flex-1 text-sm leading-snug font-medium [overflow-wrap:anywhere] ${muted ? 'text-muted-foreground' : ''}`}>
                {name}
              </span>
            </button>
            {shown.length ? (
              /* `contents`: the group draws no box of its own, so each badge is an item of the line. */
              <div data-module-badges="" className="contents">
                {shown.map((badge, at) => (
                  <span key={isValidElement(badge) && badge.key !== null ? badge.key : at} data-module-badge="" className="mt-1 flex shrink-0 items-center">
                    {badge}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          {status || onIntro ? (
            <div data-module-trail="" className="ml-auto flex max-w-full min-w-0 items-start gap-1.5">
              {status ? <span className="flex min-h-6 min-w-0 items-center">{status}</span> : null}
              {onIntro ? <IntroButton name={name} onIntro={onIntro} /> : null}
            </div>
          ) : null}
        </div>
        {/* The job's step and bar first, right under the name; then its update's detail, which leaves the bar to this. */}
        {progress ? (
          <div data-module-progress="" className="mt-1 pr-1 pl-[3.25rem]">
            {progress}
          </div>
        ) : null}
        {under ? (
          <div data-module-under="" className="pr-1 pl-[3.25rem]">
            {under}
          </div>
        ) : null}
        {open ? (
          <div id={body} data-module-row-body="" className="mt-1 space-y-1.5 pr-1 pb-1 pl-[3.25rem]">
            {children}
          </div>
        ) : null}
      </div>
    </li>
  )
}

/** The one short status at the end of a folded row; it is what gives way when room runs out, never the name. */
function Status({ children, tone = 'muted', label }: { children: ReactNode; tone?: 'muted' | 'warn'; label?: string }) {
  return (
    <span
      data-row-status=""
      title={label}
      className={`max-w-[7rem] truncate text-[11px] ${tone === 'warn' ? 'text-amber-800 dark:text-amber-400' : 'text-muted-foreground'}`}
    >
      {children}
    </span>
  )
}

/** The foot of an open row: Remove (from this kehikko) and Uninstall (from this computer), side by side. */
function RowFoot({ children }: { children: ReactNode }) {
  return (
    <div data-row-foot="" className="flex flex-wrap items-start gap-x-3 gap-y-1 pt-0.5">
      {children}
    </div>
  )
}

/** A small button of a row's foot. */
function FootButton({ children, onClick, hint }: { children: ReactNode; onClick(): void; hint: string }) {
  return (
    <Hint label={hint} side="bottom">
      <button type="button" className="text-muted-foreground hover:text-foreground text-[11px] underline" onClick={onClick}>
        {children}
      </button>
    </Hint>
  )
}

const REMOVE_HINT = 'take it off this kehikko — it stays registered, and stays on any other kehikko'
const UNINSTALL_HINT = 'take it off this computer: stopped, and everything Kehikot put here for it removed (the “remove” button only takes it off this kehikko)'

/** The one sentence an open row says. */
function Sentence({ text }: { text: string }) {
  const said = firstSentence(text)
  return said ? <p className="text-muted-foreground text-xs leading-relaxed" data-row-sentence="">{said}</p> : null
}

/**
 * An official module that is not on this machine: greyed, because it cannot be placed yet, and under
 * the registered rows of its shelf. Opened, one button installs it; while it installs the bar says
 * which step it is on; a failure is the server's sentence, and the button tries again. One that needs
 * a newer app than this one says so and has no button: the host would refuse the module once here.
 */
export function AvailableRow({
  row,
  open,
  onToggle,
  onInstall,
  onRemove,
  refused,
  onIntro,
}: {
  row: Available
  open: boolean
  onToggle(): void
  onInstall(): void
  /** Open "What <name> is", read from the release an install would take: the "?". */
  onIntro?(): void
  /** One of the person's own: take it off My modules (and delete what an earlier attempt cloned). */
  onRemove?(): void
  refused: string | null
}) {
  const install = row.entry.install
  /* How far it has got, step by step, with a bar (`StepProgress`); a failure says the step and why. */
  const job = useJob(row.id)
  const shownJob = job && job.kind === 'install' && (working(install) || job.failed) ? job : null
  const isWorking = working(install)
  const failed = install?.state === 'failed' ? install.why : refused
  const newer = row.entry.newer
  const status =
    isWorking ? (
      <Status>installing</Status>
    ) : failed ? (
      <Status tone="warn">failed</Status>
    ) : (
      <Status>not installed</Status>
    )
  const badges = [
    newer ? (
      <Badge key="newer" variant="outline" className="text-muted-foreground cursor-default px-1.5 py-0 text-[10px] font-normal" title={protocolDetailSaid(newer.protocol, newer.has)}>
        needs a newer Kehikot
      </Badge>
    ) : null,
    row.entry.mine ? <AddedByYou key="mine" repo={repoSaid(row.entry)} /> : null,
  ]
  return (
    <RowShell
      id={row.id}
      name={row.name}
      open={open}
      onToggle={onToggle}
      muted
      dot={<RunDot look={lookOf('not-installed')} />}
      icon={<ModuleIcon id={row.id} icon={row.entry.icon} name={row.name} className="text-muted-foreground size-3.5" />}
      status={status}
      progress={shownJob ? <StepProgress job={shownJob} /> : null}
      badges={badges}
      onIntro={onIntro}
    >
      <Sentence text={row.summary} />
      {newer ? (
        <p className="text-muted-foreground text-xs leading-relaxed" title={protocolDetailSaid(newer.protocol, newer.has)} data-needs-newer>
          {newer.app ? `Needs Kehikot ${newer.app} or later.` : 'Needs a newer version of Kehikot than this one.'}
        </p>
      ) : failed ? (
        <p role="alert" className="text-xs leading-relaxed text-amber-800 dark:text-amber-400">
          <GitSaid said={failed} />
        </p>
      ) : install?.state === 'installing' ? (
        <p className="text-muted-foreground text-xs">{installStepSaid(install.step)}…</p>
      ) : null}
      {newer ? null : (
        <Hint label={`clone ${repoSaid(row.entry)}, install it and register it on this computer`} side="bottom">
          <Button variant="secondary" size="sm" className="h-6 px-2 text-xs" data-row-primary="" disabled={isWorking} onClick={onInstall}>
            {isWorking ? 'Installing…' : failed ? 'Try again' : 'Install'}
          </Button>
        </Hint>
      )}
      {onRemove && !isWorking ? (
        <RowFoot>
          <RemoveMine name={row.name} installed={false} onRemove={onRemove} />
        </RowFoot>
      ) : null}
    </RowShell>
  )
}

const working = (install: Available['entry']['install']): boolean => install?.state === 'installing'

/** An install's step from an older host, which says no more than this. */
function installStepSaid(step: string): string {
  return step === 'cloning' ? 'Downloading' : step === 'installing' ? 'Installing dependencies' : step === 'preparing' ? 'Building the page' : step === 'registering' ? 'Registering' : step
}

export function ModuleRow({
  row,
  open,
  onToggle,
  onPlace,
  onUnplace,
  onRemove,
  onUninstall,
  refused,
  onIntro,
  runs,
  update = null,
  under = null,
  updated = null,
}: {
  row: Registered
  /** Where it runs from (Kehikko development), when that is said. */
  runs?: ReactNode
  /** Its update, when it has one: Update or Updating… (`InlineUpdate`), at the end of its first line. Given, the row's border is blue. */
  update?: ReactNode
  /** The version change and what it brings, or the whole update row: inside this row, under its name (`ModuleUpdateUnder`). */
  under?: ReactNode
  /** It was just updated (`justUpdated`): the green border, and the "What's new" badge first on its line. */
  updated?: JustUpdated | null
  open: boolean
  onToggle(): void
  /** `keyboard`: the keyboard was on the button, which goes with the press. */
  onPlace(keyboard: boolean): void
  onUnplace(): void
  /** One of the person's own: take it off this computer. */
  onRemove?(): void
  /** Uninstall: off this computer fully; asked once first. `projects`: its saved data in projects too. */
  onUninstall(projects: boolean): void
  /** Why the last press on it was refused. */
  refused?: string | null
  /** Open "What <name> is" (its introduction, how to use it, what it works with): the "?". */
  onIntro?(): void
}) {
  const { presence, placed } = row
  const trouble = attention(presence)
  const job = useJob(row.id)
  /* The ONE place this row's job is drawn — its step, time and bar. The update detail under its name
     (`ModuleUpdateDetail`) leaves it to this, so a running update is one bar, never two. Shown while the
     host says it is installing or updating, and for as long as the job itself runs or has failed. */
  const shownJob = job && (presence.lifecycle === 'installing' || presence.lifecycle === 'updating' || job.failed || job.step !== 'done') ? job : null
  /* The word at the end, only where the dot's colour is not enough: what the host itself is doing
     (asleep, starting, updating), and a module it cannot speak to. Plain "not running" gets no word —
     it is the resting state of the list. */
  const word = presence.lifecycle ?? (presence.condition === 'incompatible' ? 'incompatible' : null)
  /* One fact, said once: while this page's update runs, its "Updating…" (`update`) says it, so the host's
     own "updating" is not said again beside it — nor is anything else in its place. */
  const saidByUpdate = Boolean(update) && presence.lifecycle === 'updating'
  const deprecated = deprecatedSaid(presence)
  const status =
    trouble || refused ? (
      <Status tone="warn" label={trouble ?? refused ?? undefined}>
        {word ?? 'needs you'}
      </Status>
    ) : saidByUpdate ? null : word ? (
      <Status>{word}</Status>
    ) : placed ? (
      <Status>{HERE}</Status>
    ) : null
  const badges = [
    updated ? <UpdatedBadge key="updated" name={row.name} updated={updated} /> : null,
    deprecated ? (
      <Hint key="deprecated" label={deprecated} side="top">
        <Badge variant="outline" className="cursor-default border-amber-600/50 px-1.5 py-0 text-[10px] font-normal text-amber-800 dark:text-amber-400">
          Deprecated
        </Badge>
      </Hint>
    ) : null,
    row.mine ? <AddedByYou key="mine" repo={row.mine.repo} /> : null,
  ]
  return (
    <RowShell
      id={row.id}
      name={row.name}
      open={open}
      onToggle={onToggle}
      dot={<ConditionDot condition={presence.condition} lifecycle={presence.lifecycle} reached={presence.reached} stopped={presence.stopped} />}
      icon={<ModuleIcon id={row.id} name={row.name} className="text-muted-foreground size-3.5" />}
      status={update ? <span className="flex min-w-0 items-center gap-1.5">{update}{status}</span> : status}
      progress={shownJob ? <StepProgress job={shownJob} /> : null}
      under={under}
      offered={Boolean(update)}
      updated={Boolean(updated)}
      badges={badges}
      onIntro={onIntro}
    >
      <Sentence text={row.summary} />
      {runs}
      {refused ? (
        <p role="alert" className="text-xs leading-relaxed text-amber-800 dark:text-amber-400">
          {refused}
        </p>
      ) : null}
      {trouble ? (
        <p role="alert" className="text-xs leading-relaxed text-amber-800 dark:text-amber-400">
          {trouble}
        </p>
      ) : null}
      <div data-row-actions="" className="flex flex-wrap items-center gap-1.5">
        {placed ? null : (
          <Hint label="put it on this kehikko" side="bottom">
            <Button
              variant="secondary"
              size="sm"
              className="h-6 px-2 text-xs"
              data-row-primary=""
              onClick={(event) => onPlace(event.currentTarget === document.activeElement)}
            >
              Add to this kehikko
            </Button>
          </Hint>
        )}
        <RunControls id={row.id} presence={presence} primary={placed} />
        {settingsOf(presence.module).length ? (
          /* Its own settings: the module's own settings window, as its container's gear opens it. */
          <Hint label={`${row.name}’s own settings`} side="bottom">
            <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" data-row-settings="" onClick={() => openModuleSettings(row.id)}>
              Settings…
            </Button>
          </Hint>
        ) : null}
      </div>
      <Details row={row} shown={trouble} onRemove={onRemove} />
      <RowFoot>
        {placed ? (
          <FootButton hint={REMOVE_HINT} onClick={onUnplace}>
            Remove
          </FootButton>
        ) : null}
        <UninstallAsk id={row.id} name={row.name} onUninstall={onUninstall} />
      </RowFoot>
    </RowShell>
  )
}

/**
 * Stop or Start, beside the row's other action.
 *
 * Stop when the module is running and this host started it: it stops the child the host holds, by its
 * handle, as Restart does, and nothing else. Disabled, with the reason, for a module started outside
 * Kehikot. Start when it is not running; a module a person stopped stays stopped until this is pressed.
 * Page-only routes (`/host/stop-module`, `/host/start`); no tool does either.
 */
function RunControls({ id, presence, primary }: { id: string; presence: Registered['presence']; primary: boolean }) {
  const control = runControl(presence)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  if (!control) return null
  const press = async (ask: typeof askStop) => {
    setBusy(true)
    setSaid(null)
    try {
      const answer = await ask(id)
      if (!answer.ok) setSaid(answer.why)
    } catch {
      setSaid('Kehikot could not be reached.')
    } finally {
      setBusy(false)
    }
  }
  if (control.kind === 'stop-disabled') {
    return (
      <Hint label={control.why} side="bottom">
        {/* A span carries the tooltip: a disabled button does not receive focus or hover. */}
        <span tabIndex={0} data-row-run="stop" aria-label={`${STOP_LABEL}: ${control.why}`} aria-disabled="true" className="inline-flex">
          <Button variant="outline" size="sm" className="h-6 px-2 text-xs" disabled tabIndex={-1}>
            {STOP_LABEL}
          </Button>
          <span className="sr-only" data-row-run-why="">{control.why}</span>
        </span>
      </Hint>
    )
  }
  const stop = control.kind === 'stop'
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="h-6 px-2 text-xs"
        data-row-run={stop ? 'stop' : 'start'}
        {...(primary ? { 'data-row-primary': '' } : {})}
        disabled={busy}
        onClick={() => void press(stop ? askStop : askStart)}
      >
        {stop ? STOP_LABEL : START_LABEL}
      </Button>
      {said ? (
        <p role="alert" className="w-full text-xs leading-relaxed text-amber-800 dark:text-amber-400">
          {said}
        </p>
      ) : null}
    </>
  )
}

/**
 * "Added by you": a module from the person's own list, which nobody else has
 * looked at. A fixed word in the badge (see `Standings` for why a badge never
 * holds a stranger's string); the repository is in the tooltip.
 */
function AddedByYou({ repo }: { repo: string }) {
  return (
    <Hint
      label={
        <span className="block max-w-[22rem] leading-relaxed break-words">
          {`You added this from ${repo}. It is not on the official list, and Kehikot does not vouch for it.`}
        </span>
      }
    >
      <Badge variant="outline" className="shrink-0 cursor-default border-dashed px-1.5 py-0 text-[10px] font-normal">
        added by you
      </Badge>
    </Hint>
  )
}

/**
 * Uninstall: take the module off this computer, as against "remove", which takes it off this kehikko.
 * Asks once, in the words of `uninstallSaid`, from what the host says will go (`uninstallPreview`):
 * the person's own folder is named as kept, and its saved data in projects is a checkbox, off, that
 * lists the projects and their sizes.
 */
function UninstallAsk({ id, name, onUninstall }: { id: string; name: string; onUninstall(projects: boolean): void }) {
  const [asking, setAsking] = useState(false)
  const [preview, setPreview] = useState<UninstallPreview | null>(null)
  const [projects, setProjects] = useState(false)
  useEffect(() => {
    if (!asking) return
    let alive = true
    setPreview(null)
    setProjects(false)
    void uninstallPreview(id)
      .then((got) => alive && setPreview(got))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [asking, id])
  if (!asking) {
    return (
      <FootButton hint={UNINSTALL_HINT} onClick={() => setAsking(true)}>
        Uninstall
      </FootButton>
    )
  }
  const box = preview ? projectsBoxSaid(preview.projects) : null
  return (
    <div role="alert" className="text-muted-foreground basis-full space-y-1 text-[11px] leading-relaxed" data-uninstall-ask="">
      <p>{uninstallSaid({ name, own: preview?.own, bytes: preview?.bytes })}</p>
      {box ? (
        <label className="flex items-start gap-1.5">
          <input type="checkbox" className="mt-0.5" checked={projects} onChange={(event) => setProjects(event.target.checked)} />
          <span>
            <span className="text-foreground">{box.label}</span>: {box.list}. Otherwise it stays, as your work.
          </span>
        </label>
      ) : null}
      <p>
        <button
          type="button"
          className="text-foreground underline"
          onClick={() => {
            setAsking(false)
            onUninstall(projects)
          }}
        >
          Uninstall
        </button>{' '}
        <button type="button" className="underline" onClick={() => setAsking(false)}>
          Cancel
        </button>
      </p>
    </div>
  )
}
