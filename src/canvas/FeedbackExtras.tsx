import { useCallback, useEffect, useRef, useState } from 'react'
import { Loading } from '@/components/ui/loading.tsx'
import { fetchDiagnostics } from '@/host/feedback.ts'
import { captureAvailable, captureRegion, type Capture, type Rect } from '@/host/shellCapture.ts'
import { secretsLeft, type ScrubContext } from '@/shared/feedbackScrub.ts'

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
  const { reading, resetDiagnostics, ...diagnosticFields } = useDiagnostics(module)
  const [capture, setCapture] = useState<Capture | null>(null)
  const [shotOn, setShotOn] = useState(false)
  const [shot, setShotImage] = useState<{ blob: Blob; url: string } | null>(null)
  const [shotTrouble, setShotTrouble] = useState<string | null>(null)
  const [taking, setTaking] = useState(false)
  const stepping = useRef(false)

  const reset = useCallback(() => {
    resetDiagnostics()
    setShotOn(false)
    setShotTrouble(null)
    setShotImage((was) => {
      if (was) URL.revokeObjectURL(was.url)
      return null
    })
  }, [resetDiagnostics])

  /* Asked once the dialog shows: whether this app can take the picture at all. Closed — not
     stepped aside for a picture — everything ticked goes. */
  useEffect(() => {
    if (shown && capture === null) void captureAvailable().then(setCapture)
    if (!shown && !stepping.current) reset()
  }, [shown, capture, reset])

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

  const handOver = async (url: string) => {
    if (!shotOn || !shot) return
    await copyImage(shot.blob)
    saveImage(shot.url, `${module}-feedback.png`)
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  return {
    shown,
    busy: reading || taking,
    ...diagnosticFields,
    capture,
    shotOn,
    setShot,
    shot,
    shotTrouble,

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
export function FeedbackExtras({ extras, disabled }: { extras: Extras; disabled: boolean }) {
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

function useDiagnostics(module: string) {
  const [diagnosticsOn, setDiagnosticsOn] = useState(false)
  const [lines, setLines] = useState<string[] | null>(null)
  const [linesTrouble, setLinesTrouble] = useState<string | null>(null)
  const [reading, setReading] = useState(false)

  const resetDiagnostics = useCallback(() => {
    setDiagnosticsOn(false)
    setLines(null)
    setLinesTrouble(null)
  }, [])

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

  const diagnostics = (): ReturnType<Extras['diagnostics']> => {
    if (!diagnosticsOn) return { ok: true, lines: null }
    if (!lines) return { ok: false, why: 'The diagnostics have not been read yet. Untick them, or wait for them.' }
    for (const [at, line] of lines.entries()) {
      const left = secretsLeft(line, PAGE_SCRUB)
      if (left.length) return { ok: false, why: `Line ${at + 1} of the diagnostics still holds ${left.join(' and ')}, so nothing was sent. Remove that line and send again.` }
    }
    return { ok: true, lines: lines.length ? lines : null }
  }

  return {
    resetDiagnostics,
    reading,
    diagnostics,
    diagnosticsOn,
    setDiagnostics,
    lines,
    remove: (at: number) => setLines((was) => (was ? was.filter((_, index) => index !== at) : was)),
    linesTrouble,
  }
}
