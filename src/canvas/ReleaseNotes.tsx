import { useEffect, useRef, useState } from 'react'

import { whatsNew } from '@/shared/markdown.ts'
import { releaseNotesTitle, releaseVersion, releasesMoved } from '@/shared/moduleReleases.ts'
import {
  fetchNotes,
  fetchReleases,
  notesTitle,
  NotesTrouble,
  releaseDate,
  releasePage,
  type Release,
} from '@/host/releaseNotes.ts'
import { SkeletonList } from '@/components/ui/skeleton.tsx'
import { Markdown } from './Markdown.tsx'
import { NotesFrame } from './NotesFrame.tsx'

type Reading = { kind: 'reading' } | { kind: 'read'; release: Release } | { kind: 'failed'; why: string; url: string; missing: boolean }

export function ReleaseNotesDialog({
  repo,
  tag,
  name,
  version,
  open,
  onOpenChange,
  opener = null,
  load = fetchNotes,
}: {
  repo: string
  tag: string
  name: string
  version: string
  open: boolean
  onOpenChange(open: boolean): void
  opener?: HTMLElement | null
  load?: typeof fetchNotes
}) {
  const [reading, setReading] = useState<Reading>({ kind: 'reading' })
  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    load(repo, tag, abort.signal).then(
      (release) => setReading({ kind: 'read', release }),
      (error: unknown) => {
        if (abort.signal.aborted) return
        const trouble = error instanceof NotesTrouble ? error : null
        setReading({
          kind: 'failed',
          why: (error as Error)?.message ?? 'no reason given',
          url: trouble?.url ?? releasePage(repo, tag),
          missing: trouble?.missing ?? false,
        })
      },
    )
    return () => abort.abort()
  }, [open, repo, tag, load])

  const page = reading.kind === 'read' ? reading.release.url : reading.kind === 'failed' ? reading.url : releasePage(repo, tag)
  const published = reading.kind === 'read' ? releaseDate(reading.release.publishedAt) : null

  return (
    <NotesFrame
      open={open}
      onOpenChange={onOpenChange}
      opener={opener}
      title={notesTitle(name, version)}
      context={
        reading.kind === 'read'
          ? [reading.release.name && reading.release.name !== tag ? reading.release.name : tag, published].filter(Boolean).join(' · ')
          : `${repo} · ${tag}`
      }
      page={page}
    >
      {reading.kind === 'reading' ? (
        <SkeletonList className="py-2" shape="lines" label="Reading the release notes…" rows={5} />
      ) : reading.kind === 'failed' ? (
        <div data-reading="" className="py-2 text-xs" data-testid="release-notes-trouble">
          <p className="text-foreground">
            {reading.missing ? `No release notes were published for ${tag}.` : "Couldn't load the release notes — open on GitHub."}
          </p>
          {reading.missing ? null : <p className="text-muted-foreground pt-1">{reading.why}</p>}
        </div>
      ) : whatsNew(reading.release.body) ? (
        <Markdown source={whatsNew(reading.release.body)} />
      ) : (
        <p className="text-muted-foreground py-2 text-xs">This release has no notes.</p>
      )}
    </NotesFrame>
  )
}

export function ModuleNotesDialog({
  repo,
  name,
  tags,
  works = {},
  open,
  onOpenChange,
  opener = null,
  load = fetchNotes,
}: {
  repo: string
  name: string
  /** Newest first. */
  tags: string[]
  /** Which Kehikot each release works with, by tag; said under its heading. Plain text. */
  works?: Record<string, string>
  open: boolean
  onOpenChange(open: boolean): void
  opener?: HTMLElement | null
  load?: typeof fetchNotes
}) {
  const page = tags.length === 1 ? releasePage(repo, tags[0]) : releasePage(repo)
  return (
    <NotesFrame
      open={open}
      onOpenChange={onOpenChange}
      opener={opener}
      title={releaseNotesTitle(name, tags)}
      context={tags.length === 1 ? `${repo} · ${tags[0]}` : `${repo} · ${tags.length} releases, newest first`}
      page={page}
    >
      <ReleaseSections repo={repo} name={name} tags={tags} works={works} open={open} load={load} />
    </NotesFrame>
  )
}

type ReleaseSectionsProps = {
  repo: string
  name: string
  /** Newest first. */
  tags: readonly string[]
  /** Which Kehikot each release works with, by tag; said under its heading. Plain text. */
  works?: Record<string, string>
  open?: boolean
  load?: typeof fetchNotes
  oneTrouble?: boolean
  /** A heading with the version and date over each release. */
  headings?: boolean
  /** Told the date of a release once it is read: for a caller that draws it elsewhere. */
  onDate?(tag: string, date: string | null): void
  /** A release to scroll to once its notes are read, with a handle marked in them (an Inbox mention). */
  focus?: { tag: string; login: string } | null
}

function useReleaseReadings({ repo, tags, open = true, load = fetchNotes, oneTrouble = false, onDate, focus }: ReleaseSectionsProps) {
  const [readings, setReadings] = useState<Record<string, Reading>>({})
  const sections = useRef(new Map<string, HTMLElement>())
  const focusRead = focus ? readings[focus.tag]?.kind ?? 'reading' : null
  useEffect(() => {
    if (!focus || focusRead === 'reading') return
    sections.current.get(focus.tag)?.scrollIntoView?.({ block: 'start' })
  }, [focus?.tag, focusRead])
  const key = tags.join(',')
  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    for (const tag of key.split(',').filter(Boolean)) {
      load(repo, tag, abort.signal).then(
        (release) => setReadings((was) => ({ ...was, [tag]: { kind: 'read', release } })),
        (error: unknown) => {
          if (abort.signal.aborted) return
          const trouble = error instanceof NotesTrouble ? error : null
          setReadings((was) => ({
            ...was,
            [tag]: { kind: 'failed', why: (error as Error)?.message ?? 'no reason given', url: trouble?.url ?? releasePage(repo, tag), missing: trouble?.missing ?? false },
          }))
        },
      )
    }
    return () => abort.abort()
  }, [open, repo, key, load])

  useEffect(() => {
    for (const [tag, reading] of Object.entries(readings)) if (reading.kind === 'read') onDate?.(tag, releaseDate(reading.release.publishedAt))
  }, [readings, onDate])

  const failures = tags.map((tag) => readings[tag]).filter((one): one is Extract<Reading, { kind: 'failed' }> => one?.kind === 'failed' && !one.missing)
  const allFailed = oneTrouble && tags.length > 0 && failures.length === tags.length

  return { readings, sections, failures, allFailed }
}

/**
 * Several releases' notes, one section each, newest first — read when `open`.
 * What a module's "What's new" and the combined "What's new" after an update
 * both show. With `oneTrouble`, a failure that befell every release (offline,
 * GitHub's limit) is said once instead of under each heading.
 */
export function ReleaseSections(props: ReleaseSectionsProps) {
  const { name, tags, focus, works = {}, headings = tags.length > 1 } = props
  const { readings, sections, failures, allFailed } = useReleaseReadings(props)
  return (
    <>
      {allFailed ? (
        <p data-reading="" className="bg-muted/60 text-muted-foreground mt-2 rounded-md px-3 py-2 text-xs leading-relaxed" data-testid="release-notes-offline" role="status">
          The release notes could not be read just now — {failures[0]!.why.replace(/^GitHub could not be reached — /, '').replace(/\.$/, '')}. They come back here once GitHub can be reached.
        </p>
      ) : null}
      {tags.map((tag) => {
        const reading = readings[tag] ?? { kind: 'reading' }
        const published = reading.kind === 'read' ? releaseDate(reading.release.publishedAt) : null
        return (
          <section
            key={tag}
            data-testid="release-notes-release"
            data-tag={tag}
            data-focus={focus?.tag === tag ? '' : undefined}
            className="pb-2"
            ref={(element) => {
              if (element) sections.current.set(tag, element)
              else sections.current.delete(tag)
            }}
          >
            {headings ? (
              <h3 className="pt-2 text-sm font-semibold">
                {name} {releaseVersion(tag)}
                {published ? <span className="text-muted-foreground pl-2 text-xs font-normal">{published}</span> : null}
              </h3>
            ) : null}
            {Object.hasOwn(works, tag) ? (
              <p data-reading="" className="text-muted-foreground pt-1 pb-1.5 text-xs" data-testid="release-notes-works">
                {works[tag]}
              </p>
            ) : null}
            {reading.kind === 'reading' ? (
              <SkeletonList className="py-2" shape="lines" label="Reading the release notes…" rows={5} />
            ) : reading.kind === 'failed' ? (
              allFailed ? null : (
                <p data-reading="" className="text-muted-foreground py-2 text-xs" data-testid="release-notes-trouble">
                  {reading.missing ? `No release notes were published for ${tag}.` : `Couldn't load the notes for ${tag}: ${reading.why}`}
                </p>
              )
            ) : whatsNew(reading.release.body) ? (
              /* The label above is the works-with sentence: the body does not say it again. */
              <Markdown source={whatsNew(reading.release.body)} withoutWorksWith={Object.hasOwn(works, tag)} mark={focus?.tag === tag ? focus.login : null} />
            ) : (
              <p className="text-muted-foreground py-2 text-xs">This release has no notes.</p>
            )}
          </section>
        )
      })}
    </>
  )
}

/**
 * What changed in one module by one update: the notes of every release it
 * moved through, `from` (left out) up to `to`, newest first. The list of
 * releases is read when it opens; if it cannot be, the release it arrived at
 * is shown alone, and a release whose notes cannot be read says so. With no
 * repository there is nothing to read, and it says that in a sentence.
 */
export function MovedNotesDialog({
  repo,
  name,
  from,
  to,
  open,
  onOpenChange,
  opener = null,
  load = fetchNotes,
  list = fetchReleases,
}: {
  repo: string | null
  name: string
  from: string | null
  to: string
  open: boolean
  onOpenChange(open: boolean): void
  opener?: HTMLElement | null
  load?: typeof fetchNotes
  list?: typeof fetchReleases
}) {
  const [tags, setTags] = useState<string[] | null>(null)
  useEffect(() => {
    if (!open || !repo) return
    const abort = new AbortController()
    list(repo, abort.signal).then(
      (releases) => setTags(releasesMoved(from, to, releases.map((one) => one.tag))),
      () => {
        if (!abort.signal.aborted) setTags(releasesMoved(from, to, []))
      },
    )
    return () => abort.abort()
  }, [open, repo, from, to, list])
  const title = tags ? releaseNotesTitle(name, tags) : `What changed in ${name}`
  const page = repo ? releasePage(repo) : null
  return (
    <NotesFrame
      open={open}
      onOpenChange={onOpenChange}
      opener={opener}
      title={title}
      context={`${name} ${from ? releaseVersion(from) : 'main'} → ${releaseVersion(to)}`}
      page={page}
    >
      {!repo ? (
        <p data-reading="" className="text-muted-foreground py-2 text-xs" data-testid="release-notes-trouble">
          The release notes for this update could not be read: this module does not say where its releases are published.
        </p>
      ) : tags === null ? (
        <SkeletonList className="py-2" shape="lines" label="Reading the release notes…" rows={5} />
      ) : (
        <ReleaseSections repo={repo} name={name} tags={tags} oneTrouble headings={tags.length > 1} />
      )}
    </NotesFrame>
  )
}
