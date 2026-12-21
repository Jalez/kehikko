import { Github, Gitlab, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useState, type ComponentProps } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx'
import type { TrackerState } from '@/shared/projects.ts'
import { ago, isTimedOutSaid, sourceName, statusSaid } from '@/shared/trackerSources.ts'
import { ageSaid, type AgeSaid } from '@/shared/trackerAge.ts'
import { shortLabel, shortRoom, trackerKind, type TrackerKind } from '@/shared/trackerStrip.ts'
import { SETTINGS_TARGETS } from '@/shared/agentSettings.ts'
import { openSettings } from '@/host/openSettings.ts'
import { isShareNotice } from '@/shared/githubShare.ts'
import { Hint } from './Hint.tsx'

export { ago }

/** What a person can press after a sentence from a read. */
const NoticeLink = (props: ComponentProps<typeof Button>) => <Button type="button" size="sm" variant="link" className="ml-1 h-5 px-1 text-[11px]" {...props} />

/**
 * A sentence from a read, and — when it says Kehikot's share of the GitHub limit is used up —
 * "Change limit", which opens Settings at the control that sets it. When it says the read timed
 * out (Jalez/kehikko#317) and a read can be started from here, "Try again".
 */
export function WithLimitLink({ text, className, onRetry }: { text: string; className?: string; onRetry?: () => void }) {
  return (
    <div className={className}>
      {text}
      {onRetry && isTimedOutSaid(text) ? (
        <NoticeLink data-try-again onClick={onRetry}>
          Try again
        </NoticeLink>
      ) : null}
      {isShareNotice(text) ? (
        <NoticeLink data-change-limit onClick={() => openSettings(SETTINGS_TARGETS.githubShare.section, SETTINGS_TARGETS.githubShare.target)}>
          Change limit
        </NoticeLink>
      ) : null}
    </div>
  )
}

/**
 * The open project's tracker reading, in the bar: how old it is, whether a
 * read is running, which source failed — and "Refresh all".
 *
 * ## One press for every container
 *
 * The host reads GitHub and GitLab once per project and every module reads
 * that one reading (`tracker.get`). So the refresh that matters is this one:
 * it reads every source again, and when it lands every container standing in
 * the project is told through `context.tracker`, and every module that reacts
 * to it re-reads. A container's own ↻ refreshes what that module shows; this
 * refreshes what all of them are shown.
 *
 * ## The age is the point
 *
 * Tracker state with no date on it is last week presented as now. So the
 * strip always says how old the reading is, and a failed source shows on the
 * strip itself — never only inside the menu — because a reading that
 * quietly stopped updating looks exactly like one that is current.
 *
 * The strip says it short: the mark of the project's forge (GitHub's, GitLab's,
 * the neutral arrows for a mix; `trackerStrip.ts`) and "5 m ago" — the person's
 * words: "just x m/h ago, no need for the 'tracker read' part". The whole
 * sentence, "trackers read 5 min ago", is the control's accessible name and
 * starts its tooltip.
 *
 * The age is the last WHOLE read's (`fullAt`), not the last change: an agent
 * refreshing one item, or somebody opening one, reads that item and nothing
 * else, so "read just now" would be untrue of the rest. Items read since are
 * said beside it — "· 1 item since" — and named, with their times, in the menu
 * and the tooltip (`trackerAge.ts`). At narrow widths that part goes first.
 *
 * ## The menu only says what was read
 *
 * One line per source — its name, its kind, what it last read or why it could
 * not, with "Try again" and "Change limit" where they apply — and "Tracker
 * settings…". Nothing is changed here: the sources, how often they are read,
 * the git remotes, the GitHub share and the news to agents are Project
 * settings › Trackers (`TrackerSettings.tsx`), which the link opens.
 */
export function TrackerReading({ tracker, onRefresh }: { tracker: TrackerState; onRefresh(): void }) {
  const now = useNow(30_000)
  const [open, setOpen] = useState(false)
  const { listing } = tracker

  const words = stripWords(tracker, now)
  const { wholeAt, said, empty, broken } = words
  const kind = trackerKind((listing ?? tracker).sources)
  const settings = empty ? SETTINGS_TARGETS.trackerAdd : SETTINGS_TARGETS.trackerSources
  const lines = (listing ?? tracker).sources.map((s): Line => {
    const off = 'off' in s && s.off === true
    const said = 'remote' in s ? statusSaid(s, now) : s.at ? ago(Date.parse(s.at), now) : 'not read yet'
    return { key: `${s.tracker}|${s.host}|${s.repo}`, name: sourceName(s), kind: s.tracker, error: off ? null : (s.error ?? null), said, off }
  })

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* The whole sentence first ("trackers read 5 min ago"), then what the reading is. */}
      <ReadingTrigger words={words} kind={kind} reading={tracker.refreshing} />
      <PopoverContent align="end" aria-label="Trackers" className="max-h-[80vh] w-80 max-w-[calc(100vw-1rem)] space-y-2 overflow-y-auto p-3 text-xs" data-tracker-menu>
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium" data-tracker-read>
            {empty ? 'Trackers' : `Trackers · ${wholeAt ? `read ${timeSaid(wholeAt)}` : said.since ? 'never read whole' : 'never read'}`}
          </span>
          {empty ? null : (
            <Button size="sm" className="h-6 px-2 text-xs" disabled={tracker.refreshing} onClick={onRefresh}>
              <RefreshCw className={`size-3 ${tracker.refreshing ? 'animate-spin' : ''}`} />
              {tracker.refreshing ? 'Reading…' : 'Refresh all'}
            </Button>
          )}
        </div>
        <ReadSinceList said={said} whole={wholeAt !== null} />
        {broken ? <p className="text-destructive">This project&apos;s tracker file will not read, so nothing is read from it.</p> : null}
        {empty ? <p className="text-muted-foreground">No sources yet.</p> : null}
        {listing?.paused ? <WithLimitLink text={listing.paused} className="text-muted-foreground" /> : null}
        {lines.length ? (
          <ul className="space-y-1.5">
            {lines.map((one) => (
              <li key={one.key} className={`leading-snug ${one.off ? 'text-muted-foreground' : ''}`} data-tracker-line={one.name}>
                <span className="font-mono">{one.name}</span>
                <span className="text-muted-foreground"> {one.kind === 'github' ? 'GitHub' : 'GitLab'}</span>
                {one.error ? (
                  <WithLimitLink text={one.error} className="text-destructive" onRetry={tracker.refreshing ? undefined : onRefresh} />
                ) : (
                  <div className="text-muted-foreground">{one.said}</div>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="border-t pt-2">
          <Button
            type="button"
            size="sm"
            variant="link"
            data-tracker-settings
            className="h-5 px-0 text-xs"
            onClick={() => {
              setOpen(false)
              openSettings(settings.section, settings.target)
            }}
          >
            Tracker settings…
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** What the strip says, worked out from the reading: the label, the "· N items since" beside it, and the tooltip. */
function stripWords(tracker: TrackerState, now: number) {
  const failed = tracker.sources.filter((s) => s.error)
  /* The whole read's time; an older host says only `at`. */
  const wholeAt = tracker.fullAt === undefined ? tracker.at : tracker.fullAt
  const said = ageSaid(tracker, now)
  const { listing } = tracker
  const broken = !!listing?.broken
  const empty = listing?.sources.length === 0 && !broken
  const words = { refreshing: tracker.refreshing, broken, empty, failed: failed.length, age: said.age, since: !!said.since, sources: tracker.sources.length }
  const label = stateLabel(words)
  /* Only beside an age or "not read whole": the other words already say what matters more. */
  const since = said.since && !tracker.refreshing && !broken && !empty && !failed.length ? said.since : null
  const sinceNames = `${said.lines.map((line) => line.replace(' · ', ' read ')).join(', ')}${said.more ? `, and ${said.more} more` : ''}`
  const tooltip = empty
    ? 'no trackers — this project has no GitHub or GitLab remote; press to add one in Settings'
    : `the GitHub and GitLab reading every module on this project shows${since ? `; read since the whole read: ${sinceNames}` : ''} — press for what was read and Refresh all`
  return { failed, wholeAt, said, empty, broken, label, short: shortLabel(words), room: shortRoom(words), since, tooltip }
}

function stateLabel(is: { refreshing: boolean; failed: number; broken: boolean; empty: boolean; age: string | null; since: boolean; sources: number }): string {
  if (is.refreshing) return 'reading the trackers…'
  if (is.broken) return 'tracker file will not read'
  if (is.empty) return 'add a tracker'
  if (is.failed) return `${is.failed === is.sources ? 'trackers' : `${is.failed} tracker${is.failed === 1 ? '' : 's'}`} not read`
  if (is.age) return `trackers read ${is.age}`
  if (is.since) return 'trackers not read whole yet'
  return is.sources ? 'trackers not read yet' : 'no trackers'
}

/**
 * The mark of where the project's tracker is: GitHub's or GitLab's when every source is that forge, the neutral
 * refresh arrows for a mix. Reading, the arrows turn and a forge's mark pulses.
 */
function KindMark({ kind, reading }: { kind: TrackerKind; reading: boolean }) {
  const Mark = kind === 'github' ? Github : kind === 'gitlab' ? Gitlab : RefreshCw
  return <Mark aria-hidden className={`size-3 ${reading ? (kind === 'mixed' ? 'animate-spin' : 'animate-pulse') : ''}`} data-tracker-mark={kind} />
}

/** The items read on their own since the whole read, in the menu: text only, a line each, newest first. */
function ReadSinceList({ said, whole }: { said: AgeSaid; whole: boolean }) {
  if (!said.lines.length) return null
  return (
    <div className="space-y-0.5" data-tracker-since-list>
      <div className="text-muted-foreground">{whole ? 'Read on their own since:' : 'Read on their own:'}</div>
      <ul className="font-mono">
        {said.lines.map((line, i) => (
          <li key={`${i}|${line}`}>{line}</li>
        ))}
      </ul>
      {said.more ? <div className="text-muted-foreground">and {said.more} more</div> : null}
    </div>
  )
}

/** One source as the menu says it. */
interface Line {
  key: string
  name: string
  kind: 'github' | 'gitlab'
  error: string | null
  said: string
  off: boolean
}

/** "12:40" today, the date and time before. */
function timeSaid(at: string): string {
  const then = new Date(at)
  const today = new Date().toDateString() === then.toDateString()
  return today ? then.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : then.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
}

/** The time, re-read every `every` ms, so "read 3 minutes ago" moves while nobody touches anything. */
export function useNow(every: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    // kehikot-polling: allow the page’s own clock for "read 3 minutes ago", no request
    const timer = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [every])
  return now
}

function ReadingTrigger({ words, kind, reading }: {
  words: ReturnType<typeof stripWords>
  kind: ReturnType<typeof trackerKind>
  reading: boolean
}) {
  const { failed, broken, empty, label, short, room, since, tooltip } = words
  return (
    <Hint label={`${since ? `${label} · ${since}` : label} — ${tooltip}`}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={since ? `${label} · ${since}` : label}
          data-tracker-kind={kind}
          /* Under 420 pixels the bar has no room for it: it goes, unless a source failed or the file will not read —
             that is said on the strip at every width. The reading is in Project settings › Trackers too. */
          className={`h-6 gap-1 px-1.5 text-[11px] font-normal has-[>svg]:px-1.5 ${failed.length || broken ? 'text-destructive' : 'text-muted-foreground hover:text-foreground max-[420px]:hidden'}`}
        >
          {empty ? <Plus className="size-3" /> : <KindMark kind={kind} reading={reading} />}
          {/* Few words ("5 m ago"); they go from sight, not from the control, under 420px. Room is kept for the
              other of its words and "reading…" (`shortRoom`), so a read starting or ending moves nothing on the bar.
              The other word is drawn by CSS (`data-tracker-room`, unseen): no text of the control, nothing read out. */}
          <span
            className="inline-grid after:invisible after:col-start-1 after:row-start-1 after:content-[attr(data-tracker-room)] max-[420px]:after:hidden"
            data-tracker-room={room.find((words) => words !== short) ?? ''}
          >
            <span className="col-start-1 row-start-1 max-[420px]:sr-only" data-tracker-short>
              {short}
            </span>
          </span>
          {/* "· 1 item since" is the first to go: under 900px only the age stays, under 640px nothing. */}
          {since ? (
            <span className="max-[900px]:hidden" data-tracker-since>
              · {since}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
    </Hint>
  )
}
