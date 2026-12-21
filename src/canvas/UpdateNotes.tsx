import { isGitReason } from '@/host/gitSaid.ts'
import { type Checkout } from '@/host/updates.ts'
import { type UpdateRow } from '@/host/updateModel.ts'
import { GitSaid } from './GitSaid.tsx'
import { CompatBadgeView } from './UpdateSummaries.tsx'
import { compatBadge } from '@/host/updateSummaries.ts'
import { ModuleIcon } from './ModuleIcon.tsx'
import { hasNotes, needsNewerSaid, needsNewerTip, releaseInView, releaseSaid, type ModuleRelease } from '@/shared/moduleReleases.ts'

export interface NotesProps {
  /** "What's new" on a module that runs releases: the notes of `release.notes`, newest first. */
  onNotes?(release: ModuleRelease, opener: HTMLElement): void
  /** What this Kehikot is: the app's version inside the desktop app, and the host's protocol. For "you have …". */
  have?: { app: string | null; protocol: string | null }
}

/** The row's first line: the module, the release or commit it runs, which Kehikot that works with, and "What's new". */
export function RowTitle({ one, onNotes, have }: { one: Checkout; onNotes?: NotesProps['onNotes']; have?: NotesProps['have'] }) {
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
export function RowNotes({ row, release, have }: { row: UpdateRow; release: ModuleRelease | undefined; have?: NotesProps['have'] }) {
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
export function ReleasesUnread({ one }: { one: Checkout }) {
  if (!one.fetchFailed) return null
  return (
    <p className="text-muted-foreground pt-1">
      {isGitReason(one.fetchFailed) ? <GitSaid said={one.fetchFailed} /> : `Its releases could not be read: ${one.fetchFailed}`}
    </p>
  )
}

/** A copy that follows a branch: how far behind it is, and the first commits coming. */
export function CommitsBehind({ one }: { one: Checkout }) {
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
