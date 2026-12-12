import { useEffect, useState } from 'react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.tsx'
import { APP_REPO, fetchNotes, fetchReleases, fetchSummaryNotes, tagFor } from '@/host/releaseNotes.ts'
import { appRange } from '@/shared/whatsNew.ts'
import { capped, moreSaid, summaryLines, type CompatBadge, type SummaryLine } from '@/host/updateSummaries.ts'
import { linesKnown, summariesOf } from '@/host/summaryMemo.ts'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/loading.tsx'

export { forgetSummaries, summariesOf } from '@/host/summaryMemo.ts'

/**
 * What an update brings, under its row in the Updates menu: the bold
 * summaries of the notes of every release it moves through, newest first, a
 * few lines and then "+N more". Usually already in hand: the check's answer
 * carried the update feed's lines (`summaryMemo.ts`), and the row draws them at
 * once with nothing asked. Otherwise read once the row is drawn — never before
 * the menu opens — from the installed copy's own notes when it has them (the
 * host asks GitHub only for a release no copy has); the page-wide memo spares
 * asking again on the next open. Each release's lines are shown as soon as they
 * are read, not when the slowest of them is. Every line is a string child:
 * nothing in the notes becomes markup or a link.
 */

export type Reading = { kind: 'reading' } | { kind: 'read'; lines: SummaryLine[]; pending: number } | { kind: 'failed'; why: string }

/** What a row says while an update's notes are being read: never a bare version change with nothing beside it. */
export const READING_WHATS_NEW = 'Reading what’s new…'

/** What a row says when none of an update's notes could be read, with the reason. */
export function notesFailedSaid(why: string): string {
  return `What’s new could not be read: ${why.replace(/\.$/, '')}.`
}

/** What is in hand, release by release (`undefined` still being read, an `Error` could not be). */
function readingOf(read: readonly (string[] | Error | undefined)[], tags: readonly string[]): Reading {
  const done = read.flatMap((lines, i) => (Array.isArray(lines) ? [{ tag: tags[i]!, lines }] : []))
  const pending = read.filter((lines) => lines === undefined).length
  if (done.length) return { kind: 'read', lines: summaryLines(done), pending }
  if (pending) return { kind: 'reading' }
  const failed = read.find((one): one is Error => one instanceof Error)
  return { kind: 'failed', why: failed?.message || 'no reason was given' }
}

export function useSummaries(repo: string | null, tags: readonly string[], load: typeof fetchNotes = fetchSummaryNotes): Reading {
  const key = repo && tags.length ? `${repo}|${tags.join(',')}` : null
  const [reading, setReading] = useState<{ key: string | null; at: Reading }>({ key, at: { kind: 'reading' } })
  /* Every release's lines already in hand (the check carried them): drawn at once, nothing asked. */
  const known = repo ? tags.map((tag) => linesKnown(repo, tag)) : []
  const inHand = key !== null && known.every((lines) => lines !== undefined)
  useEffect(() => {
    if (!key || !repo || inHand) return
    let live = true
    const list = key.split('|')[1]!.split(',')
    /* Each release told as it lands, in the order of the releases, never held for the slowest. */
    const read: (string[] | Error | undefined)[] = list.map(() => undefined)
    list.forEach((tag, i) => {
      summariesOf(repo, tag, load).then(
        (lines) => {
          read[i] = lines
        },
        (error: unknown) => {
          read[i] = error instanceof Error ? error : new Error(String(error))
        },
      ).then(() => {
        if (live) setReading({ key, at: readingOf(read, list) })
      })
    })
    return () => {
      live = false
    }
  }, [key, repo, load, inHand])
  if (inHand) return readingOf(known, tags)
  return reading.key === key ? reading.at : { kind: 'reading' }
}

/**
 * The lines themselves. While they are read, "Reading what's new…" and as many
 * quiet placeholder lines as there are releases besides (up to the cap), so the
 * row hardly moves when they arrive; when none could be read, that and why.
 */
export function UpdateSummaries({
  repo,
  tags,
  onMore,
  load,
}: {
  repo: string | null
  /** Newest first; null while they are still being worked out. */
  tags: readonly string[] | null
  /** "+N more": the notes of every release in a dialog. */
  onMore?(opener: HTMLElement): void
  load?: typeof fetchNotes
}) {
  const reading = useSummaries(repo, tags ?? [], load)
  if (!repo || (tags !== null && tags.length === 0)) return null
  if (reading.kind === 'failed') {
    return (
      <p className="text-muted-foreground pt-1" data-testid="updates-summaries-failed">
        {notesFailedSaid(reading.why)}
      </p>
    )
  }
  if (tags === null || reading.kind === 'reading') {
    return (
      <ul className="space-y-0.5 pt-1" data-testid="updates-summaries-reading">
        {(tags ?? ['']).slice(0, 3).map((tag, i) => (
          <li key={tag} className="flex h-4 items-center">
            {i === 0 ? <span className="text-muted-foreground">{READING_WHATS_NEW}</span> : <Skeleton className="h-2 w-3/4 rounded-sm" />}
          </li>
        ))}
      </ul>
    )
  }
  if (reading.lines.length === 0 && reading.pending === 0) return null
  const { shown, more } = capped(reading.lines)
  /* Releases still being read keep their quiet line, so the row hardly moves when they land. */
  const waiting = more > 0 ? 0 : Math.max(0, Math.min(reading.pending, 3 - shown.length))
  return (
    <ul className="text-foreground space-y-0.5 pt-1" data-testid="updates-summaries">
      {shown.map((line, i) => (
        <li key={`${line.tag}-${i}`} className="flex min-h-4 items-start gap-1.5 leading-4" data-testid="updates-summary" data-tag={line.tag}>
          <span aria-hidden className="text-muted-foreground shrink-0">
            •
          </span>
          {/* Wrapped, never cut: the whole headline is read. */}
          <span className="min-w-0 flex-1 break-words">{line.text}</span>
        </li>
      ))}
      {Array.from({ length: waiting }, (_, i) => (
        <li key={`waiting-${i}`} aria-hidden className="flex h-4 items-center" data-testid="updates-summary-reading">
          <Skeleton className="h-2 w-3/4 rounded-sm" />
        </li>
      ))}
      {more > 0 ? (
        <li className="flex h-4 items-center pl-3">
          {onMore ? (
            <button
              type="button"
              data-testid="updates-summaries-more"
              className="text-muted-foreground hover:text-foreground focus-visible:ring-ring rounded-sm text-[11px] underline-offset-2 outline-none hover:underline focus-visible:ring-2"
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                onMore(event.currentTarget)
              }}
            >
              {moreSaid(more)}
            </button>
          ) : (
            <span className="text-muted-foreground text-[11px]" data-testid="updates-summaries-more">
              {moreSaid(more)}
            </span>
          )}
        </li>
      ) : null}
    </ul>
  )
}

/** "Kehikot 0.1.129+" beside a release: quiet when this Kehikot meets it, a warning when it does not. */
export function CompatBadgeView({ badge }: { badge: CompatBadge }) {
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>
        <span
          data-testid="updates-compat"
          data-warn={badge.warn ? '' : undefined}
          aria-label={badge.warn ? `${badge.text}. ${badge.tip}` : badge.text}
          className={cn(
            'inline-flex h-4 shrink-0 items-center rounded-sm border px-1 text-[10px] leading-none font-normal whitespace-nowrap',
            badge.warn
              ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              : 'text-muted-foreground border-border',
          )}
        >
          {badge.text}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <span className="block">{badge.tip}</span>
        <span className="block opacity-70" data-compat-detail>
          {badge.detail}
        </span>
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * The app releases an update of the app moves through, newest first: every
 * one after `from` up to `to`, from the app's release list. Null while the
 * list is read; `to` alone when it cannot be.
 */
export function useAppTags(from: string | null, to: string | null, list: typeof fetchReleases = fetchReleases): string[] | null {
  const [tags, setTags] = useState<{ key: string; tags: string[] } | null>(null)
  const key = `${from ?? ''}>${to ?? ''}`
  useEffect(() => {
    if (!to) return
    let live = true
    const alone = [tagFor(to)]
    list(APP_REPO).then(
      (releases) => {
        if (!live) return
        const range = appRange(releases.filter((one) => !one.prerelease).map((one) => one.tag), from, to)
        setTags({ key, tags: range && range.length ? range : alone })
      },
      () => {
        if (live) setTags({ key, tags: alone })
      },
    )
    return () => {
      live = false
    }
  }, [key, from, to, list])
  if (!to) return []
  return tags?.key === key ? tags.tags : null
}
