import { useCallback, useEffect, useRef, useState } from 'react'

import { Badge } from '@/components/ui/badge.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal.tsx'
import { DropdownMenuItem, DropdownMenuLabel } from '@/components/ui/dropdown-menu.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Loading, Skeleton, useSlow } from '@/components/ui/loading.tsx'
import { Textarea } from '@/components/ui/textarea.tsx'
import { cachedFeedback, FeedbackRefused, fetchDiagnostics, fetchFeedback, sendFeedback, type Listing, type Status } from '@/host/feedback.ts'
import { captureAvailable, captureRegion, type Capture, type Rect } from '@/host/shellCapture.ts'
import { secretsLeft, type ScrubContext } from '@/shared/feedbackScrub.ts'
import { AddItem } from './Menu.tsx'

/*
 * Feedback on a module, or on Kehikot itself: the GitHub issues this person opened in its
 * repository, each with its live status, and a way to open a new one. The "Feedback" row of a Help
 * menu — the bar's for Kehikot (`Help.tsx`), a container's for its module (`HeaderMenus.tsx`) — with
 * the list beside it. A host control rather than the module's: every module has a repository and
 * none has to ask for this. The repository and the account are the server's business; see
 * `server/git/feedback.ts`.
 */

/**
 * What one module's feedback list holds, for whichever menu is showing it.
 *
 * One per Help menu, and wherever that menu's Feedback row is drawn — a container's "?" or the
 * Help section of its "⋯" — one reading and one dialog behind it, so the list is the same list
 * wherever it is opened from.
 */
export interface FeedbackState {
  listing: Listing | null
  /** The one line said instead of, or under, the list: reading, a refusal, or that there is none yet. */
  line: string | null
  /** The server said no repository is known for this module: `line` says why and what to do, and nothing can be sent. */
  nowhere: boolean
  /** The list is being read and there is nothing cached to show meanwhile. */
  loading: boolean
  /** Reading has gone on past `SLOW_AFTER_MS`. */
  slow: boolean
  /** Stop waiting for GitHub. */
  cancel(): void
  /** Reading stopped by the person: the list offers Try again. */
  stopped: boolean
  retry(): void
  /** The menu showing this opened or closed: read on the way in, stop reading on the way out. */
  opened(open: boolean): void
  writing: boolean
  write(writing: boolean): void
  /** A send landed: show what is cached now. */
  sent(): void
}

export function useFeedback(module: string): FeedbackState {
  const [listing, setListing] = useState<Listing | null>(() => cachedFeedback(module))
  const [loading, setLoading] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  const [nowhere, setNowhere] = useState(false)
  const [writing, setWriting] = useState(false)
  const [stopped, setStopped] = useState(false)
  const asking = useRef<AbortController | null>(null)

  /* Asked every time the menu opens: an issue's status changes on GitHub, not
     here, and the server's minute of cache is what keeps this from being a
     request per glance. */
  const load = useCallback(async () => {
    asking.current?.abort()
    const stop = new AbortController()
    asking.current = stop
    setLoading(true)
    setStopped(false)
    try {
      setListing(await fetchFeedback(module, stop.signal))
      setTrouble(null)
      setNowhere(false)
    } catch (error) {
      if (stop.signal.aborted) return
      setTrouble((error as Error).message)
      setNowhere(error instanceof FeedbackRefused && error.nowhere)
    } finally {
      if (!stop.signal.aborted) setLoading(false)
    }
  }, [module])

  useEffect(() => () => asking.current?.abort(), [])

  const opened = useCallback(
    (open: boolean) => {
      if (open) void load()
      else asking.current?.abort()
    },
    [load],
  )
  const cancel = useCallback(() => {
    asking.current?.abort()
    setLoading(false)
    setStopped(true)
  }, [])
  const retry = useCallback(() => void load(), [load])
  const slow = useSlow(loading)
  const sent = useCallback(() => setListing(cachedFeedback(module)), [module])

  const line = trouble
    ? trouble
    : !listing
      ? stopped
        ? 'Stopped waiting for GitHub.'
        : null
      : listing.items.length === 0
        ? 'No feedback from you yet'
        : null

  return { listing, line, nowhere: nowhere && !listing, loading: loading && !listing, slow, cancel, stopped, retry, opened, writing, write: setWriting, sent }
}

/** The list itself: what was sent, each with its status, and the way to send something new. */
export function FeedbackRows({ feedback }: { feedback: FeedbackState }) {
  const { listing, line } = feedback
  const waiting = feedback.loading
  return (
    <>
      <DropdownMenuLabel className="truncate">
        your feedback{listing ? <span className="font-mono font-normal"> · {listing.repo}</span> : null}
      </DropdownMenuLabel>
      {(listing?.items ?? []).map((item) => (
        <DropdownMenuItem
          key={item.number}
          className="cursor-default text-xs"
          title={item.url}
          onSelect={() => window.open(item.url, '_blank', 'noopener,noreferrer')}
        >
          <span className="text-muted-foreground shrink-0 font-mono text-[10px]">#{item.number}</span>
          <span className="min-w-0 flex-1 truncate">{item.title}</span>
          <StatusBadge status={item.status} />
        </DropdownMenuItem>
      ))}
      {waiting ? <FeedbackWaiting feedback={feedback} /> : null}
      {line ? <p className="text-muted-foreground px-2 py-1.5 text-xs">{line}</p> : null}
      {feedback.stopped && !waiting ? (
        <DropdownMenuItem
          className="cursor-default text-xs"
          onSelect={(event) => {
            event.preventDefault()
            feedback.retry()
          }}
        >
          Try again
        </DropdownMenuItem>
      ) : null}
      <AddItem onAdd={() => feedback.write(true)}>new feedback…</AddItem>
    </>
  )
}

/**
 * While the list is first read: the app's spinner on top, and three rows the
 * shape of feedback items pulsing under it, so the menu does not jump when the
 * list lands. Past 8 s a quiet line says GitHub is slow, with a way out.
 */
function FeedbackWaiting({ feedback }: { feedback: FeedbackState }) {
  return (
    <div className="px-2 py-1.5" data-testid="feedback-loading">
      <Loading label="Reading feedback from GitHub…" />
      <div className="mt-2 space-y-2" aria-hidden>
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex items-center gap-2">
            <Skeleton className="h-3 w-7 shrink-0" />
            <Skeleton className="h-3 min-w-0 flex-1" />
            <Skeleton className="h-4 w-10 shrink-0 rounded-full" />
          </div>
        ))}
      </div>
      {feedback.slow ? (
        <p className="text-muted-foreground mt-2 text-xs" data-testid="feedback-slow">
          Still reading — GitHub is slow to answer
        </p>
      ) : null}
      {feedback.slow ? (
        <DropdownMenuItem
          className="cursor-default text-xs"
          onSelect={(event) => {
            event.preventDefault()
            feedback.cancel()
          }}
        >
          Cancel
        </DropdownMenuItem>
      ) : null}
    </div>
  )
}

const STATUS_LOOK: Record<Status, string> = {
  open: 'text-foreground',
  completed: 'border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  'not planned': 'border-transparent bg-muted text-muted-foreground',
  closed: 'border-transparent bg-muted text-muted-foreground',
}

function StatusBadge({ status }: { status: Status }) {
  return (
    <Badge variant="outline" className={`px-1.5 py-0 text-[10px] font-normal ${STATUS_LOOK[status]}`}>
      {status}
    </Badge>
  )
}

/**
 * A new issue, written in the host's own modal.
 *
 * A refusal keeps the dialog and what was typed in it, with the server's
 * sentence; only a send that landed closes it.
 */
export function FeedbackDialog({
  feedback,
  module,
  name,
  kehikko,
  space,
  frame,
}: {
  feedback: FeedbackState
  module: string
  name: string
  kehikko: string | null
  /** The space the project is in, its ids joined by `/`; null for Root. */
  space: string | null
  /** Where the module's container is in the window, for its screenshot; absent where there is no container (Kehikot itself). */
  frame?: () => Rect | null
}) {
  const open = feedback.writing
  const onOpenChange = feedback.write
  const repo = feedback.listing?.repo ?? null
  const onSent = feedback.sent
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  /* Diagnostics and a screenshot: a module's feedback only, both off until ticked. */
  const extras = useExtras(module, open && module !== 'host' && !feedback.nowhere, frame, onOpenChange)

  const send = async () => {
    if (!title.trim() || sending || feedback.nowhere) return
    const diagnostics = extras.diagnostics()
    if (!diagnostics.ok) {
      setTrouble(diagnostics.why)
      return
    }
    setSending(true)
    setTrouble(null)
    try {
      const item = await sendFeedback({ module, title, body, kehikko, space, ...(diagnostics.lines ? { diagnostics: diagnostics.lines } : {}) })
      await extras.handOver(item.url)
      setTitle('')
      setBody('')
      extras.reset()
      onSent()
      onOpenChange(false)
    } catch (error) {
      setTrouble((error as Error).message)
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !sending && onOpenChange(next)}>
      <ModalContent className="sm:max-w-lg">
        <ModalHeader
          title={<>Feedback on {name}</>}
          titleClassName="text-base"
          description={
            /* No repository is known: say so, and what the person can do, instead of promising one. */
            feedback.nowhere ? (
              <span data-testid="feedback-nowhere">{feedback.line}</span>
            ) : (
              <>
                This will be posted as a GitHub issue in{' '}
              {repo ? <span className="font-mono">{repo}</span> : "this module's repository"} under your account, with a
              line saying which module version, kehikko and space it came from.
              </>
            )
          }
          descriptionClassName="text-sm leading-relaxed"
        />
        <ModalBody>

        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          aria-label="title"
          placeholder="Title"
          maxLength={200}
          disabled={sending}
          autoFocus
          onKeyDown={(event) => {
            if (event.key === 'Enter') void send()
          }}
        />
        <Textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          aria-label="description"
          placeholder="What happened, or what you would like"
          maxLength={20_000}
          disabled={sending}
          className="max-h-[50vh] min-h-32"
        />

        {extras.shown ? <FeedbackExtras extras={extras} disabled={sending} /> : null}

        {trouble ? <p className="text-destructive text-xs">{trouble}</p> : null}

        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="sm" disabled={sending} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={sending || !title.trim() || feedback.nowhere || extras.busy} onClick={() => void send()}>
            {sending ? 'Sending…' : 'Send feedback'}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Dialog>
  )
}

/** The page cannot know the home folder or the projects; the host scrubbed for those, and checks again. */
const PAGE_SCRUB: ScrubContext = { home: null, projects: [] }

/** How long the dialog stays out of the way while the shell takes the picture: its closing animation and a frame. */
const STEP_ASIDE_MS = 250

export interface Extras {
  /** Whether this dialog offers them: a module's, with a repository to send to. */
  shown: boolean
  /** Something is being read or taken: Send waits. */
  busy: boolean
  diagnosticsOn: boolean
  setDiagnostics(on: boolean): void
  /** The lines as they will be sent, null until read. */
  lines: string[] | null
  remove(at: number): void
  linesTrouble: string | null
  capture: Capture | null
  shotOn: boolean
  setShot(on: boolean): void
  shot: { blob: Blob; url: string } | null
  shotTrouble: string | null
  /** What goes in the POST: no diagnostics, or the lines kept — refused here when one still holds a secret. */
  diagnostics(): { ok: true; lines: string[] | null } | { ok: false; why: string }
  /** After the issue is filed: the picture onto the clipboard and saved, and the issue opened to paste it into. */
  handOver(url: string): Promise<void>
  reset(): void
}

/** The diagnostics and screenshot of one module's feedback dialog: everything off until the person ticks it. */
export function useExtras(module: string, shown: boolean, frame: (() => Rect | null) | undefined, setOpen: (open: boolean) => void): Extras {
  const [diagnosticsOn, setDiagnosticsOn] = useState(false)
  const [lines, setLines] = useState<string[] | null>(null)
  const [linesTrouble, setLinesTrouble] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [capture, setCapture] = useState<Capture | null>(null)
  const [shotOn, setShotOn] = useState(false)
  const [shot, setShotImage] = useState<{ blob: Blob; url: string } | null>(null)
  const [shotTrouble, setShotTrouble] = useState<string | null>(null)
  const [taking, setTaking] = useState(false)
  const stepping = useRef(false)

  const reset = useCallback(() => {
    setDiagnosticsOn(false)
    setLines(null)
    setLinesTrouble(null)
    setShotOn(false)
    setShotTrouble(null)
    setShotImage((was) => {
      if (was) URL.revokeObjectURL(was.url)
      return null
    })
  }, [])

  /* Asked once the dialog shows: whether this app can take the picture at all. Closed — not
     stepped aside for a picture — everything ticked goes. */
  useEffect(() => {
    if (shown && capture === null) void captureAvailable().then(setCapture)
    if (!shown && !stepping.current) reset()
  }, [shown, capture, reset])

  const setDiagnostics = (on: boolean) => {
    setDiagnosticsOn(on)
    setLinesTrouble(null)
    if (!on || lines) return
    setReading(true)
    fetchDiagnostics(module)
      .then(setLines)
      .catch((error: Error) => setLinesTrouble(error.message))
      .finally(() => setReading(false))
  }

  const setShot = (on: boolean) => {
    setShotOn(on)
    setShotTrouble(null)
    if (!on || shot || capture?.ok !== true) return
    const rect = frame?.()
    if (!rect) {
      setShotTrouble('The module’s container is not on screen, so there is nothing to take a picture of.')
      return
    }
    /* The dialog covers the container, and the shell draws what is on screen: it steps aside for the picture. */
    stepping.current = true
    setTaking(true)
    setOpen(false)
    void new Promise((resolve) => setTimeout(resolve, STEP_ASIDE_MS))
      .then(() => captureRegion(frame?.() ?? rect))
      .then((blob) => setShotImage({ blob, url: URL.createObjectURL(blob) }))
      .catch((error: Error) => setShotTrouble(error.message))
      .finally(() => {
        setOpen(true)
        stepping.current = false
        setTaking(false)
      })
  }

  const diagnostics = (): ReturnType<Extras['diagnostics']> => {
    if (!diagnosticsOn) return { ok: true, lines: null }
    if (!lines) return { ok: false, why: 'The diagnostics have not been read yet. Untick them, or wait for them.' }
    for (const [at, line] of lines.entries()) {
      const left = secretsLeft(line, PAGE_SCRUB)
      if (left.length) return { ok: false, why: `Line ${at + 1} of the diagnostics still holds ${left.join(' and ')}, so nothing was sent. Remove that line and send again.` }
    }
    return { ok: true, lines: lines.length ? lines : null }
  }

  const handOver = async (url: string) => {
    if (!shotOn || !shot) return
    await copyImage(shot.blob)
    saveImage(shot.url, `${module}-feedback.png`)
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  return {
    shown,
    busy: reading || taking,
    diagnosticsOn,
    setDiagnostics,
    lines,
    remove: (at) => setLines((was) => (was ? was.filter((_, index) => index !== at) : was)),
    linesTrouble,
    capture,
    shotOn,
    setShot,
    shot,
    shotTrouble,
    diagnostics,
    handOver,
    reset,
  }
}

/** Onto the clipboard, where the browser lets it; nothing said when it does not (the file is saved too). */
async function copyImage(blob: Blob): Promise<void> {
  try {
    const Item = (window as unknown as { ClipboardItem?: new (items: Record<string, Blob>) => unknown }).ClipboardItem
    if (!Item || !navigator.clipboard?.write) return
    await navigator.clipboard.write([new Item({ 'image/png': blob }) as ClipboardItem])
  } catch {
    /* Refused or unsupported: the saved file is there to drag in. */
  }
}

/** Saved where this browser saves downloads; never sent anywhere. */
function saveImage(url: string, name: string): void {
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  } catch {
    /* Nothing more to do: the clipboard has it, or the person can tick it again. */
  }
}

/**
 * The two choices, each with exactly what it adds shown under it before anything is sent. What an
 * issue says is public when its repository is: the dialog says so beside them.
 */
function FeedbackExtras({ extras, disabled }: { extras: Extras; disabled: boolean }) {
  const shotWhy = extras.capture && !extras.capture.ok ? extras.capture.why : null
  return (
    <div className="space-y-2 text-xs" data-testid="feedback-extras">
      <p className="text-muted-foreground">
        GitHub issues in a public repository can be read by anyone — and so can anything you add below.
      </p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          aria-label="Add diagnostics"
          checked={extras.diagnosticsOn}
          disabled={disabled}
          onChange={(event) => extras.setDiagnostics(event.target.checked)}
        />
        Add diagnostics: versions, the module’s state, and recent log lines about it
      </label>
      {extras.diagnosticsOn ? <DiagnosticsPreview extras={extras} disabled={disabled} /> : null}
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          aria-label="Add a screenshot of the module"
          checked={extras.shotOn}
          disabled={disabled || !extras.capture?.ok}
          onChange={(event) => extras.setShot(event.target.checked)}
        />
        Add a screenshot of the module
      </label>
      {shotWhy ? <p className="text-muted-foreground" data-testid="feedback-shot-unavailable">{shotWhy}</p> : null}
      {extras.shotOn ? <ShotPreview extras={extras} /> : null}
    </div>
  )
}

function DiagnosticsPreview({ extras, disabled }: { extras: Extras; disabled: boolean }) {
  if (extras.linesTrouble) return <p className="text-destructive">{extras.linesTrouble}</p>
  if (!extras.lines) return <Loading label="Reading diagnostics…" />
  return (
    <div className="bg-muted/40 max-h-48 overflow-auto rounded border p-1.5" data-testid="feedback-diagnostics">
      <p className="text-muted-foreground mb-1">Exactly what is added. Remove any line you do not want sent.</p>
      <ul className="space-y-0.5 font-mono text-[10px]">
        {extras.lines.map((line, at) => (
          <li key={`${at}:${line}`} className="flex items-start gap-1">
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground shrink-0 px-1"
              aria-label={`Remove line ${at + 1}`}
              disabled={disabled}
              onClick={() => extras.remove(at)}
            >
              ×
            </button>
            <span className="min-w-0 break-all whitespace-pre-wrap">{line}</span>
          </li>
        ))}
      </ul>
      {extras.lines.length === 0 ? <p className="text-muted-foreground">Every line removed: no diagnostics are added.</p> : null}
    </div>
  )
}

function ShotPreview({ extras }: { extras: Extras }) {
  if (extras.shotTrouble) return <p className="text-destructive">{extras.shotTrouble}</p>
  if (!extras.shot) return <Loading label="Taking the picture…" />
  return (
    <div className="space-y-1" data-testid="feedback-shot">
      <img src={extras.shot.url} alt="Screenshot of the module" className="max-h-48 rounded border" />
      <p className="text-muted-foreground">
        It may show what is in your project. GitHub does not let an app attach a picture to an issue: once the issue is filed it
        opens on GitHub, with this picture saved to your downloads and on your clipboard, to paste or drag in. It is sent nowhere else.
      </p>
    </div>
  )
}
