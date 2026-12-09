import { ClipboardCopy, FolderSearch, Gauge } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Label } from '@/components/ui/label.tsx'
import { Loading } from '@/components/ui/loading.tsx'
import { Progress } from '@/components/ui/progress.tsx'
import { Switch } from '@/components/ui/switch.tsx'
import { onMac } from '@/host/openSettings.ts'
import { doneShare, fetchPerfWithAuto, leftSaid, PERF_AUTO, PERF_PRIVACY, revealPerf, revealWords, setPerfAuto, startPerf, stopPerf, waitPerf, type PerfState } from '@/host/perfClient.ts'

/**
 * "Record performance (2 min)" in Settings › About › Diagnostics (`server/base/perfRecorder.ts`): what it records,
 * said before the press; a countdown and Stop early while it runs; then where it was saved, Reveal in Finder and Copy
 * summary, ready to paste into an issue.
 *
 * One button does Record and Stop early, so focus stays where the person pressed. The countdown is the page's own
 * clock; the result arrives by a wait the host answers when the folder is written (`?wait=`), never a poll.
 */
/* A button's words wrap rather than run out of a narrow window (200 pixels). */
const NARROW = 'h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left'

export function PerfRecording() {
  const [state, setState] = useState<PerfState | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [auto, setAuto] = useState<boolean | null>(null)
  const live = useRef(true)

  useEffect(() => {
    live.current = true
    const abort = new AbortController()
    void fetchPerfWithAuto(abort.signal).then((got) => {
      if (!live.current) return
      if (got.state) setState(got.state)
      setAuto(got.auto)
    })
    return () => {
      live.current = false
      abort.abort()
    }
  }, [])

  const busy = state?.state === 'recording' || state?.state === 'saving'

  /* While a window runs: the page's clock for the countdown, and one wait at a time for the result. */
  useEffect(() => {
    if (!busy) return
    const tick = setInterval(() => setNow(Date.now()), 1000)
    const abort = new AbortController()
    void (async () => {
      for (;;) {
        const got = await waitPerf(abort.signal)
        if (abort.signal.aborted) return
        if (!got) {
          setSaid('Kehikot did not answer. The recording may still be saved in the logs folder.')
          return
        }
        setState(got)
        if (got.state !== 'recording' && got.state !== 'saving') return
      }
    })()
    return () => {
      clearInterval(tick)
      abort.abort()
    }
  }, [busy])

  const press = useCallback(async () => {
    setSaid(null)
    if (state?.state === 'recording') {
      const got = await stopPerf()
      if (got) setState(got)
      return
    }
    const started = await startPerf()
    if (started.state) setState(started.state)
    if (started.why) setSaid(started.why)
    setNow(Date.now())
  }, [state])

  const copy = useCallback(async () => {
    if (state?.state !== 'saved') return
    try {
      await navigator.clipboard.writeText(state.summary)
      setSaid('Copied the summary. Paste it into the issue, and attach the folder if you are asked for it.')
    } catch {
      setSaid('The summary could not be copied. It is summary.md in the folder.')
    }
  }, [state])

  const turn = useCallback(async (on: boolean) => {
    setAuto(on)
    const got = await setPerfAuto(on)
    setAuto(got)
    if (got !== on) setSaid('Kehikot did not take that setting. Try again.')
  }, [])

  const reveal = useCallback(async () => {
    const why = await revealPerf()
    setSaid(why)
  }, [])

  const recording = state?.state === 'recording' ? state : null
  return (
    <div className="mt-3 rounded-lg border px-4 py-3" data-perf-recording>
      <div className="flex min-w-0 items-start gap-3">
        <span className="text-muted-foreground flex shrink-0 pt-0.5" aria-hidden>
          <Gauge className="size-4" />
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <p className="text-sm font-medium" id="perf-recording-label">
              Record performance (2 min)
            </p>
            <p className="text-muted-foreground text-xs">{PERF_PRIVACY}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant={recording ? 'outline' : 'default'} disabled={state?.state === 'saving'} onClick={() => void press()} aria-describedby="perf-recording-label" data-perf-press>
              {/* Short, so it fits beside its row's icon at 200 pixels; the row's title, which describes it, says the rest. */}
              {recording ? 'Stop early' : 'Record'}
            </Button>
            {recording ? (
              <span className="text-muted-foreground text-xs tabular-nums" data-perf-left>
                Recording… {leftSaid(recording.endsAt, now)}
              </span>
            ) : null}
            {state?.state === 'saving' ? <Loading label="Saving the recording…" /> : null}
          </div>
          {recording ? <Progress value={doneShare(recording, now)} aria-label="How much of the recording is done" /> : null}
          {state?.state === 'saved' ? (
            <div className="space-y-2" data-perf-saved>
              <p className="text-xs break-all" role="status">
                Saved: <span className="font-mono">{state.dir}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" className={NARROW} onClick={() => void reveal()} data-perf-reveal>
                  <FolderSearch />
                  {revealWords(onMac())}
                </Button>
                <Button size="sm" variant="outline" className={NARROW} onClick={() => void copy()} data-perf-copy>
                  <ClipboardCopy />
                  Copy summary
                </Button>
              </div>
            </div>
          ) : null}
          {state?.state === 'failed' ? (
            <p className="text-destructive text-xs" role="status">
              {state.why}
            </p>
          ) : null}
          {said ? (
            <p className="text-muted-foreground text-xs" role="status" data-perf-said>
              {said}
            </p>
          ) : null}
          {auto !== null ? (
            /* Its words under the label and switch, the row's whole width: beside the switch they wrapped a word a line at 200 pixels. */
            <div className="space-y-1 border-t pt-2.5" data-perf-auto>
              <div className="flex min-w-0 items-start justify-between gap-3">
                <Label htmlFor="perf-auto" className="min-w-0 flex-1 text-xs leading-snug font-normal">
                  {PERF_AUTO.label}
                </Label>
                <Switch id="perf-auto" checked={auto} onCheckedChange={(on) => void turn(on)} aria-describedby="perf-auto-about" className="shrink-0" />
              </div>
              <p id="perf-auto-about" className="text-muted-foreground text-xs leading-relaxed">
                {PERF_AUTO.description}
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
