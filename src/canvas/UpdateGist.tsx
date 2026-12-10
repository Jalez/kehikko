import { notesFailedSaid, READING_WHATS_NEW, useSummaries } from './UpdateSummaries.tsx'

/**
 * What an update is, at a glance, on one line beside its version change: the bold text of the first
 * bullet of the newest of `tags` (`noteSummaries`) — the releases an offered update moves through,
 * or the one a module was just updated to. Read with the same memo as the
 * summary lines of the full update row (`useSummaries`), so the two never read twice. While the notes
 * are read it says "Reading what's new…", and when they could not be read it says so and why — an
 * offered update is never a bare version change with nothing beside it. Plain text, never markup.
 */
export function UpdateGist({ repo, tags }: { repo: string | null; tags: readonly string[] }) {
  const reading = useSummaries(repo, tags)
  if (!repo || tags.length === 0) return null
  if (reading.kind === 'failed') {
    const said = notesFailedSaid(reading.why)
    return (
      <span className="min-w-0 flex-1 truncate" data-testid="updates-gist-failed" title={said}>
        {said}
      </span>
    )
  }
  const newest = reading.kind === 'read' ? reading.lines.find((line) => line.tag === tags[0]) : undefined
  /* The newest release's line, once it is in; another release's only when the newest has nothing to say. */
  const line = newest ?? (reading.kind === 'read' && reading.pending === 0 ? reading.lines[0] : undefined)
  if (!line) {
    if (reading.kind === 'read' && reading.pending === 0) return null
    return (
      <span className="min-w-0 flex-1 truncate" data-testid="updates-gist-reading">
        {READING_WHATS_NEW}
      </span>
    )
  }
  return (
    <span className="text-foreground min-w-0 flex-1 truncate" data-testid="updates-gist" data-tag={line.tag} title={line.text}>
      {line.text}
    </span>
  )
}
