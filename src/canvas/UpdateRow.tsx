import { Loading } from '@/components/ui/loading.tsx'
import { Button } from '@/components/ui/button.tsx'
import { isGitReason } from '@/host/gitSaid.ts'
import { isCheckout, offersAppRestart, type Checkout, type Outcome, type Preview, type Reading } from '@/host/updates.ts'
import { heldSaid, type HeldRestart } from '@/host/restartQueue.ts'
import {
  appNotes,
  moduleRow,
  previewText,
  restartNowWord,
  rowPresses,
  rowShows,
  type RowPress,
  RESTART_ANYWAY_ARMED,
  RESTART_THE_HOST,
  RESTART_TO_UPDATE,
  stateText,
  type UpdateRow,
} from '@/host/updateModel.ts'
import { GitSaid } from './GitSaid.tsx'
import { CompatBadgeView, UpdateSummaries, useAppTags } from './UpdateSummaries.tsx'
import { compatBadge, summaryTags } from '@/host/updateSummaries.ts'
import { KehikkoMark } from './Mark.tsx'
import { ModuleIcon } from './ModuleIcon.tsx'
import { NotesButton } from './ReleaseNotes.tsx'
import { APP_REPO } from '@/host/releaseNotes.ts'
import { hasNotes, needsNewerSaid, needsNewerTip, releaseInView, releaseSaid, stepBackAsked, type ModuleRelease } from '@/shared/moduleReleases.ts'
import type { JobSaid } from '@/host/jobSteps.ts'
import { Progress } from '@/components/ui/progress'
import { StepProgress } from './StepProgress.tsx'
import type { UpdatesEngine } from './useUpdatesEngine.tsx'

/* One update row, every state and every button, as the Updates menu (`Updates.tsx`) and the module list draw it;
   the desktop app's own row; and "Update all". */

/** "Update all (N)", while more than one waits or one needs fetching first, and nothing is updating. */
export function UpdateAllButton({ engine }: { engine: UpdatesEngine }) {
  const { everything, unfetchedOnes, updating, updateAll, ready } = engine
  if (!((everything > 1 || unfetchedOnes.length > 0) && !updating)) return null
  return (
    <Button size="sm" className="h-7 text-xs" onClick={() => void updateAll(ready.map((one) => one.id), unfetchedOnes.map((one) => one.id))}>
      Update all ({everything})
    </Button>
  )
}

/**
 * Update rows as the menu always drew them — every state, every button (Update, step back, Cancel,
 * Try again, Restart anyway, What's new, pins, staleness, what waits) — for the checkouts `only` picks:
 * the host's own in the Updates menu, each module's in the module list.
 */
export function UpdateRows({
  engine,
  only,
  stepsDrawn = false,
}: {
  engine: UpdatesEngine
  only: (id: string) => boolean
  /** Its step, time and bar are drawn by what holds these rows (the module list's row, `ModuleRow`): not again here. */
  stepsDrawn?: boolean
}) {
  const { outcomes, asked, updating, mine, pins, told, steps, check, retryingIds, updateAll, cancel, retry, armed, restartAnyway, restartApp, showModuleNotes, app, attention } = engine
  const shownRows = attention.filter((one) => only(one.id))
  return (
    <>
              {shownRows.map((one) => {
                const outcome = outcomes[one.id] ?? null
                return (
                  <div
                    key={one.id}
                    data-updates-id={one.id}
                    tabIndex={asked === one.id ? -1 : undefined}
                    className={asked === one.id ? 'ring-ring rounded-md ring-2 outline-none' : undefined}
                  >
                  <Row
                    row={moduleRow(
                      one,
                      outcome,
                      updating && mine(one.id) ? updating.running[one.id]! : null,
                      Object.hasOwn(pins, one.id) ? pins[one.id] : undefined,
                      Object.hasOwn(told, one.id) ? told[one.id] : undefined,
                    )}
                    reading={one}
                    job={Object.hasOwn(steps, one.id) && steps[one.id]!.kind === 'update' ? steps[one.id]! : null}
                    stepsDrawn={stepsDrawn}
                    outcome={outcome}
                    preview={check && Object.hasOwn(check.previews, one.id) ? check.previews[one.id] : undefined}
                    retrying={retryingIds.includes(one.id)}
                    disabled={updating !== null}
                    onUpdate={() => void updateAll([one.id])}
                    onStepBack={(to) => void updateAll([one.id], [], { [one.id]: to })}
                    /* Only this page's own update, and only before the checkout
                       has moved: from then on nothing is cancelled. */
                    onCancel={updating && mine(one.id) && updating.running[one.id] === 'updating' ? cancel : null}
                    onRetry={() => void retry(one.id)}
                    armed={armed?.id === one.id ? armed.sentence : null}
                    onAnyway={() => void restartAnyway(one.id)}
                    onRestartApp={
                      offersAppRestart(outcome, check?.restartable ?? false) ? () => void restartApp() : null
                    }
                    onNotes={(release, opener) => showModuleNotes(one.id, one.name, release, opener)}
                    have={{ app: app?.current ?? null, protocol: check?.protocol ?? null }}
                  />
                  </div>
                )
              })}

    </>
  )
}

/**
 * The desktop app itself: always the first row inside the app, in the same
 * words as a module row. The engine downloads on its own, so the only action
 * is "Restart to update" once an update is ready, and "Try again" after a
 * failure.
 */
export function AppRow({
  row,
  held = null,
  onRestartNow = () => {},
  onApply,
  onRetry,
  onNotes,
}: {
  row: UpdateRow
  /** An app restart held behind queued work (protocol 2.110.0): said, with Restart now, instead of the button. */
  held?: HeldRestart | null
  onRestartNow?(): void
  onApply(): void
  onRetry(): void
  /** Show a version's release notes. See `appNotes`. */
  onNotes?(version: string, opener: HTMLElement): void
}) {
  const offered = appNotes(row)
  const running = offered.find((one) => !one.pending)
  const coming = offered.find((one) => one.pending)
  const comingTags = useAppTags(row.current ?? null, coming?.version ?? null)
  return (
    <div className="mb-2 rounded-md border px-3 py-2 text-xs" data-testid="updates-app" data-state={row.state}>
      <div className="flex items-center gap-2">
        <KehikkoMark working={false} className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-medium">Kehikot app</span>
        <span className="text-muted-foreground shrink-0 font-mono text-[11px]">{row.current}</span>
        {running && onNotes ? <NotesButton version={running.version} onShow={(opener) => onNotes(running.version, opener)} /> : null}
      </div>
      {row.state === 'checking' ? (
        <Loading className="pt-1 text-xs" label={stateText(row)} />
      ) : (
        <p data-reading="" className={row.state === 'failed' ? 'text-destructive pt-1' : row.state === 'uptodate' || row.state === 'unknown' ? 'text-muted-foreground pt-1' : 'text-foreground pt-1'}>
          {stateText(row)}
        </p>
      )}
      {row.state === 'updating' && row.activity === 'downloading' ? (
        <Progress className="mt-1.5 h-1" value={row.progress === null ? null : Math.round(row.progress * 100)} aria-label={`Kehikot app: ${stateText(row)}`} />
      ) : null}
      {coming && onNotes ? (
        <div className="text-muted-foreground flex items-center gap-1.5 pt-1" data-testid="updates-app-coming">
          <span className="min-w-0 flex-1 truncate">{coming.label}</span>
          <NotesButton version={coming.version} onShow={(opener) => onNotes(coming.version, opener)} />
        </div>
      ) : null}
      {coming ? <UpdateSummaries repo={APP_REPO} tags={comingTags} onMore={onNotes ? (opener) => onNotes(coming.version, opener) : undefined} /> : null}
      {row.state === 'ready' && held ? (
        <div className="flex items-center gap-2 pt-1.5" data-testid="updates-app-held">
          <span className="text-muted-foreground min-w-0 flex-1 text-xs">{heldSaid(held)}</span>
          <Button variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={onRestartNow}>
            Restart now
          </Button>
        </div>
      ) : row.state === 'ready' ? (
        <div className="flex justify-end pt-1.5">
          <Button size="sm" className="h-6 px-2 text-xs" onClick={onApply}>
            {RESTART_TO_UPDATE}
          </Button>
        </div>
      ) : row.state === 'failed' ? (
        <div className="flex justify-end pt-1.5">
          <Button variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  )
}

interface RowProps {
  /** The same state the app row and the header indicator read. */
  row: UpdateRow
  reading: Reading
  /** Its update as it goes, step by step: drawn inside this row, under its name, unless `stepsDrawn`. */
  job?: JobSaid | null
  /** The job is drawn by what holds this row (the module list's row): one bar per job, so not here. */
  stepsDrawn?: boolean
  outcome: Outcome | null
  /** What pressing Update would do to its running module, said first. Absent when it is not running. */
  preview?: Preview
  /** Its module is being started again from a failed row. */
  retrying: boolean
  /** Something else is being updated; this one waits. */
  disabled: boolean
  onUpdate(): void
  /** "Step back" on a step back that waits for the person (`release.back.ask`): the release it moves to. */
  onStepBack?(to: string): void
  /** Null once the update cannot be cancelled, or is not this page's to cancel. */
  onCancel: (() => void) | null
  onRetry(): void
  /** "Restart anyway" has had its first press: what the server says the second will stop and end. Null when it is not armed. */
  armed: string | null
  /** A press on "Restart anyway": the first arms, the second restarts. Drawn only when `row.anyway`. */
  onAnyway(): void
  /** Null unless the host's server changed and the app can restart it — then the note says to do it by hand. */
  onRestartApp: (() => void) | null
  /** "What's new" on a module that runs releases: the notes of `release.notes`, newest first. */
  onNotes?(release: ModuleRelease, opener: HTMLElement): void
  /** What this Kehikot is: the app's version inside the desktop app, and the host's protocol. For "you have …". */
  have?: { app: string | null; protocol: string | null }
}

/** One checkout that needs a person: where it is, what is coming, and what can be done. */
function Row(props: RowProps) {
  const { row, reading, job = null, stepsDrawn = false, onNotes, have } = props
  if (!isCheckout(reading)) return <UnreadableRow row={row} reading={reading} />
  const one = reading
  const release = one.release
  /* A copy that runs releases says them — "Journeys 1.5.0 → 1.6.0" — in place of commits. */
  const releases = release !== undefined && release.follows !== 'main'
  return (
    <div className="rounded-md border px-3 py-2 text-xs" data-testid="updates-row" data-state={row.state}>
      <RowTitle one={one} {...(onNotes ? { onNotes } : {})} {...(have ? { have } : {})} />
      {job && !stepsDrawn ? <StepProgress job={job} className="pt-1" /> : null}
      {release && summaryTags(release).length ? (
        <UpdateSummaries repo={release.repo} tags={summaryTags(release)} onMore={onNotes ? (opener) => onNotes(release, opener) : undefined} />
      ) : null}
      <RowNotes row={row} release={release} {...(have ? { have } : {})} />
      {releases ? <ReleasesUnread one={one} /> : <CommitsBehind one={one} />}
      <RowAction {...props} one={one} />
    </div>
  )
}

/** A checkout that could not be read: its name, and why. */
function UnreadableRow({ row, reading }: { row: UpdateRow; reading: Exclude<Reading, Checkout> }) {
  return (
    <div className="rounded-md border px-3 py-2 text-xs" data-testid="updates-row" data-state={row.state}>
      <p className="flex items-center gap-2 font-medium">
        <ModuleIcon id={reading.id} name={reading.name} />
        {reading.name}
      </p>
      <p className="text-muted-foreground">{reading.error}</p>
    </div>
  )
}

/** The row's first line: the module, the release or commit it runs, which Kehikot that works with, and "What's new". */
function RowTitle({ one, onNotes, have }: { one: Checkout; onNotes?: RowProps['onNotes']; have?: RowProps['have'] }) {
  const release = one.release
  /* Which Kehikot the release in view works with, as a badge. Left out when that is the one installed and a newer one is said below: "up to date" already says it works. */
  const badge = release && !(needsNewerSaid(release, have) && !release.target) ? compatBadge(release, releaseInView(release), have) : null
  return (
    <div className="flex items-center gap-2">
      <ModuleIcon id={one.id} name={one.name} />
      <span className="min-w-0 flex-1 truncate font-medium" data-testid="updates-row-title">
        {one.name}
        {release ? <span className="text-muted-foreground pl-1.5 font-normal">{releaseSaid(release)}</span> : null}
      </span>
      {release ? null : (
        <span className="text-muted-foreground shrink-0 font-mono text-[11px]">
          {one.branch ?? 'detached'} @ {one.commit}
        </span>
      )}
      {badge ? <CompatBadgeView badge={badge} /> : null}
      {hasNotes(release) && onNotes ? (
        <WhatsNew release={release} onShow={(opener) => onNotes(release, opener)} />
      ) : null}
    </div>
  )
}

/** What else is true of the module: a newer release it cannot take yet, running from source, pinned, what the switch waits on. */
function RowNotes({ row, release, have }: { row: UpdateRow; release: ModuleRelease | undefined; have?: RowProps['have'] }) {
  return (
    <>
      {release && !release.back && needsNewerSaid(release, have) ? (
        /* One sentence for the newer release's need, with the protocol in the tooltip. */
        <p className="text-muted-foreground pt-1" data-testid="updates-needs-newer" title={needsNewerTip(release, have) ?? undefined}>
          {needsNewerSaid(release, have)}
        </p>
      ) : null}
      {row.fromSource ? (
        /* Plain, and not an error: the module works. The log is in its details in the modules list. */
        <p className="text-muted-foreground pt-1" data-testid="updates-from-source">
          {row.fromSource}
        </p>
      ) : null}
      {row.state === 'pinned' ? (
        <p className="pt-1 text-amber-800 dark:text-amber-300" data-testid="updates-pinned">
          {row.reason}
        </p>
      ) : null}
      {row.autoSaid ? (
        <p className={row.autoFailed ? 'text-destructive pt-1' : 'text-foreground pt-1'} data-testid="updates-auto-waiting" data-until={row.autoFailed ? 'retry' : undefined}>
          {row.autoSaid}
        </p>
      ) : null}
    </>
  )
}

/** A copy that runs releases: said only when its releases could not be read. */
function ReleasesUnread({ one }: { one: Checkout }) {
  if (!one.fetchFailed) return null
  return (
    <p className="text-muted-foreground pt-1">
      {isGitReason(one.fetchFailed) ? <GitSaid said={one.fetchFailed} /> : `Its releases could not be read: ${one.fetchFailed}`}
    </p>
  )
}

/** A copy that follows a branch: how far behind it is, and the first commits coming. */
function CommitsBehind({ one }: { one: Checkout }) {
  return (
    <>
      <p className={one.behind ? 'text-foreground pt-1' : 'text-muted-foreground pt-1'}>
        {one.behind
          ? `${one.behind} new commit${one.behind === 1 ? '' : 's'} on ${one.upstream}`
          : one.waiting
            ? `New commits on ${one.upstream} — Check now fetches them`
            : 'Up to date'}
        {one.fetchFailed ? (
          <span className="text-muted-foreground">
            {' — '}
            {isGitReason(one.fetchFailed) ? <GitSaid said={one.fetchFailed} /> : `GitHub could not be reached: ${one.fetchFailed}`}
          </span>
        ) : null}
      </p>
      {one.incoming.length ? (
        <ul className="text-muted-foreground mt-1 space-y-0.5">
          {one.incoming.slice(0, 5).map((commit) => (
            <li key={commit.hash} className="truncate">
              <span className="font-mono">{commit.hash}</span> {commit.subject}
            </li>
          ))}
          {one.behind > 5 ? <li>and {one.behind - 5} more</li> : null}
        </ul>
      ) : null}
    </>
  )
}

/** What can be done about the row now, or what was just done: one of these at a time. */
function RowAction(props: RowProps & { one: Checkout }) {
  const { row, one, outcome, retrying } = props
  const release = one.release
  /* What shows, and which presses, is `rowShows`/`rowPresses` — the same the lifecycle model presses. */
  const shows = rowShows(row, outcome, one, { retrying, stepBack: Boolean(release?.back && stepBackAsked(release)) })
  switch (shows) {
    case 'running':
      return <RowRunning row={row} retrying={retrying} stepped={props.job != null} onCancel={props.onCancel} />
    case 'previous':
      return <RowPrevious row={row} armed={props.armed} onAnyway={props.onAnyway} />
    case 'updated':
      return outcome?.kind === 'updated' ? <RowUpdated outcome={outcome} onRestartApp={props.onRestartApp} /> : null
    case 'failed':
      return <RowFailed row={row} outcome={outcome} armed={props.armed} presses={rowPresses(row, shows, outcome)} onRetry={props.onRetry} onAnyway={props.onAnyway} />
    case 'update':
      return <RowUpdate row={row} preview={props.preview} disabled={props.disabled} onUpdate={props.onUpdate} />
    case 'blocked':
      /* Behind, but not something this host will touch on its own. */
      return <p className="text-muted-foreground pt-1.5">Not updated automatically: {one.blocked}.</p>
    case 'step-back':
      return release ? <RowStepBack release={release} disabled={props.disabled} {...(props.onStepBack ? { onStepBack: props.onStepBack } : {})} /> : null
    default:
      return null
  }
}

/**
 * One line for every step, in the row's own words: "Updating…", "Installing what changed…", "Restarting…".
 * `stepped`: its job's step, time and bar are already drawn (`StepProgress`), which say all of that — so
 * only Cancel is left here, and nothing that turns as a second loading indicator.
 */
function RowRunning({ row, retrying, stepped, onCancel }: { row: UpdateRow; retrying: boolean; stepped: boolean; onCancel: (() => void) | null }) {
  const said = !stepped || retrying
  if (!said && !onCancel) return null
  return (
    <div className="flex items-center gap-2 pt-1.5" data-testid="updates-running">
      {said ? <KehikkoMark working className="text-foreground size-5 shrink-0" /> : null}
      <span className="text-muted-foreground flex-1">{said ? (retrying ? 'Restarting…' : stateText(row)) : null}</span>
      {onCancel && !retrying ? (
        <Button variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={onCancel}>
          Cancel
        </Button>
      ) : null}
    </div>
  )
}

function RowUpdated({ outcome, onRestartApp }: { outcome: Extract<Outcome, { kind: 'updated' }>; onRestartApp: (() => void) | null }) {
  return (
    <div className="pt-1.5">
      <p className="text-foreground">{outcome.note}</p>
      {outcome.installFailed ? <p className="text-destructive">{outcome.installFailed}</p> : null}
      {onRestartApp ? (
        <Button size="sm" className="mt-1.5 h-6 px-2 text-xs" onClick={onRestartApp}>
          {RESTART_THE_HOST}
        </Button>
      ) : null}
    </div>
  )
}

function RowFailed({
  row,
  outcome,
  armed,
  onRetry,
  onAnyway,
  presses,
}: Pick<RowProps, 'row' | 'outcome' | 'armed' | 'onRetry' | 'onAnyway'> & { presses: readonly RowPress[] }) {
  return (
    <div className="pt-1.5" data-testid="updates-failed">
      {/* Armed, the row says what the second press stops and ends, in
          place of why the first restart was refused. */}
      <p className="text-destructive" data-testid={armed !== null && row.anyway ? 'updates-armed' : undefined}>
        {armed !== null && row.anyway ? armed : <GitSaid said={outcome?.kind === 'failed' ? outcome.why : (row.reason ?? '')} />}
      </p>
      {outcome?.kind === 'failed' && outcome.detail?.length ? (
        <pre className="bg-muted text-muted-foreground mt-1 max-h-28 overflow-auto rounded px-2 py-1 font-mono text-[10px] leading-snug whitespace-pre-wrap">
          {outcome.detail.join('\n')}
        </pre>
      ) : null}
      {/* A kept module that is running refuses the ordinary restart every time: only "Restart now" is offered (`rowPresses`). */}
      {presses.includes('retry') ? (
        <Button variant="outline" size="sm" className="mt-1.5 h-6 px-2 text-xs" onClick={onRetry}>
          {row.retryWord ?? 'Try again'}
        </Button>
      ) : null}
      {presses.includes('anyway') ? <RestartNow row={row} armed={armed} onAnyway={onAnyway} /> : null}
    </div>
  )
}

/** "Restart now", the kept module's one restart: the first press arms, the second restarts (`anyway.ts`). */
function RestartNow({ row, armed, onAnyway }: Pick<RowProps, 'armed' | 'onAnyway'> & { row: Pick<UpdateRow, 'holds'> }) {
  /* One button for both presses, as `ClearButton` is: the words and `aria-pressed` say which of the two this press is. */
  return (
    <Button
      variant="outline"
      size="sm"
      aria-pressed={armed !== null}
      className={`mt-1.5 h-6 px-2 text-xs ${armed !== null ? 'border-destructive/50 bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive' : ''}`}
      onClick={onAnyway}
    >
      {armed !== null ? RESTART_ANYWAY_ARMED : restartNowWord(row)}
    </Button>
  )
}

/** Updated, and kept running on the version before: what it is, and its one button. Not a failure. */
export function RowPrevious({ row, armed, onAnyway }: Pick<RowProps, 'armed' | 'onAnyway'> & { row: Pick<UpdateRow, 'holds' | 'reason'> }) {
  return (
    <div className="pt-1.5" data-testid="updates-previous">
      <p className="text-foreground" data-testid={armed !== null ? 'updates-armed' : undefined}>
        {armed !== null ? armed : row.reason}
      </p>
      <RestartNow row={row} armed={armed} onAnyway={onAnyway} />
    </div>
  )
}

function RowUpdate({ row, preview, disabled, onUpdate }: { row: Pick<UpdateRow, 'state' | 'live'>; preview: Preview | undefined; disabled: boolean; onUpdate(): void }) {
  return (
    <div className="flex items-end gap-2 pt-1.5">
      {/* Said before the press: there is no second button to decline. */}
      <p className={`flex-1 ${preview === 'restart' || preview === 'self' ? 'text-foreground' : 'text-muted-foreground'}`} data-testid="updates-preview">
        {preview ? previewText(preview, row.live) : null}
      </p>
      <Button size="sm" className="h-6 shrink-0 px-2 text-xs" disabled={disabled} onClick={onUpdate}>
        {/* It goes by itself: the press is for not waiting. */}
        {row.state === 'scheduled' ? 'Update now' : 'Update'}
      </Button>
    </div>
  )
}

/** Its release needs a newer Kehikot, and the older one that works here might not suit what is on this machine: the person decides. */
function RowStepBack({ release, disabled, onStepBack }: { release: ModuleRelease; disabled: boolean; onStepBack?(to: string): void }) {
  return (
    <div className="pt-1.5" data-testid="updates-step-back">
      <p className="text-foreground font-medium">{stepBackAsked(release)}</p>
      <p className="text-muted-foreground">{release.back!.ask}</p>
      {onStepBack ? (
        <div className="flex justify-end pt-1">
          <Button size="sm" variant="outline" className="h-6 shrink-0 px-2 text-xs" disabled={disabled} onClick={() => onStepBack(release.back!.to)}>
            Step back
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/**
 * "What's new" beside a module that runs releases: opens the notes of every
 * release since the one it runs (or of the one it runs, when up to date). The
 * press stops where it is, as `NotesButton`'s does.
 */
export function WhatsNew({ release, onShow }: { release: ModuleRelease; onShow(opener: HTMLElement): void }) {
  const several = release.notes.length > 1
  return (
    <button
      type="button"
      data-testid="updates-whats-new"
      aria-label={several ? `What's new in the ${release.notes.length} releases since the one it runs` : "What's new"}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring shrink-0 rounded-sm text-[11px] underline-offset-2 outline-none hover:underline focus-visible:ring-2"
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onShow(event.currentTarget)
      }}
    >
      What's new
    </button>
  )
}
