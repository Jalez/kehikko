import { Eye, Workflow } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx'
import { ORCHESTRATOR_DOOR, type OrchestratorDone, type OrchestratorDoor } from '@/host/orchestratorClient.ts'
import { onMapChanged } from '@/host/mapClient.ts'
import { orchestratorLine, type OrchestratorView } from '@/shared/orchestrator.ts'

/**
 * The project orchestrator in the bar (protocol 2.122.0): one line saying it is running things, how many runs are at
 * work and how many watches are open, its Log, and one Stop that halts it and everything it started. Stopped, the
 * line says so and Stop becomes Resume — both the person's presses. The log lists every act with Take back where it
 * can be done (a start stops its run, a link is removed, orchestrating is put back, a watch is removed; an answer
 * cannot be taken back). Nothing is drawn where there is no orchestrator, or Map and flows is off.
 */

/** The orchestrator of a project, read again whenever the host says its map changed, and every half minute. */
export function useOrchestrator(project: number | null, door: Pick<OrchestratorDoor, 'load'> = ORCHESTRATOR_DOOR): [OrchestratorView | null, (view: OrchestratorView) => void] {
  const [view, setView] = useState<OrchestratorView | null>(null)
  useEffect(() => {
    setView(null)
    if (project === null) return
    let live = true
    const read = () => void door.load(project).then((got) => live && setView(got))
    read()
    const off = onMapChanged((changed) => changed === project && read())
    const timer = setInterval(read, 30_000)
    return () => {
      live = false
      off()
      clearInterval(timer)
    }
  }, [project, door])
  return [view, setView]
}

/** The line for the bar, for the project on screen: null where there is none (a missing project, no project). */
export function useOrchestratorBar(project: { id: number; missing?: boolean } | null): ReactNode {
  const id = project && !project.missing ? project.id : null
  const [view, setView] = useOrchestrator(id)
  return id === null ? null : <OrchestratorLine project={id} view={view} onView={setView} />
}

const when = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function OrchestratorLine({
  project,
  view,
  onView,
  door = ORCHESTRATOR_DOOR,
}: {
  project: number
  view: OrchestratorView | null
  onView(view: OrchestratorView): void
  door?: Pick<OrchestratorDoor, 'stop' | 'resume' | 'takeBack'>
}) {
  const [trouble, setTrouble] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  if (!view || !view.mapOn || !view.space) return null
  const done = (got: OrchestratorDone) => {
    if (got.ok) {
      setTrouble(null)
      setSaid(got.said ?? null)
      onView(got.view)
    } else setTrouble(got.why)
  }
  const stopped = view.stoppedAt !== null
  return (
    <div className="flex shrink-0 items-center gap-1 text-xs" data-orchestrator-line role="status" aria-live="polite">
      <Workflow aria-hidden className={`size-3.5 ${stopped ? 'text-muted-foreground' : 'text-emerald-600'}`} />
      {/* After Stop, what each run's module said, in words — a run that could not be stopped, and why, is held apart (host slice H3). */}
      <span className="max-w-[28ch] truncate max-[640px]:hidden" data-orchestrator-said>
        {orchestratorLine(view)}
      </span>
      {stopped && said ? (
        <span className="text-muted-foreground max-w-[24ch] truncate max-[900px]:sr-only" data-orchestrator-stop-said title={said}>
          {said}
        </span>
      ) : null}
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs" data-orchestrator-log-button aria-haspopup="dialog">
            Log
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-96 max-w-[90vw] p-3" data-orchestrator-log>
          <h3 className="mb-2 text-sm font-semibold">What the orchestrator did</h3>
          {view.watches.length ? (
            <section className="mb-2 space-y-1" aria-label="Open watches">
              {view.watches.map((one) => (
                <div key={one.id} className="flex items-start justify-between gap-2" data-orchestrator-watch={one.id}>
                  <span className="min-w-0">
                    <Eye aria-hidden className="mr-1 inline size-3" />
                    {one.about}, when {one.when}: <span className="text-muted-foreground">{one.why}</span>
                  </span>
                  {one.log !== null ? (
                    <Button variant="outline" size="sm" className="h-6 shrink-0 px-1.5 text-xs" onClick={() => void door.takeBack(project, one.log!).then(done)}>
                      Remove
                    </Button>
                  ) : null}
                </div>
              ))}
            </section>
          ) : null}
          {view.log.length === 0 ? <p className="text-muted-foreground">Nothing yet.</p> : null}
          <ol className="max-h-72 space-y-1 overflow-auto">
            {view.log.map((line) => (
              <li key={line.id} className="flex items-start justify-between gap-2" data-orchestrator-act={line.id} data-act={line.act}>
                <span className={`min-w-0 ${line.takenBack !== null ? 'text-muted-foreground line-through' : ''}`}>
                  <span className="text-muted-foreground tabular-nums">{when(line.at)}</span> {line.said}
                  {line.act === 'answer' ? <span className="text-muted-foreground"> (an answer cannot be taken back)</span> : null}
                </span>
                {line.canTakeBack ? (
                  <Button variant="outline" size="sm" className="h-6 shrink-0 px-1.5 text-xs" data-take-back={line.id} onClick={() => void door.takeBack(project, line.id).then(done)}>
                    Take back
                  </Button>
                ) : null}
              </li>
            ))}
          </ol>
          {said ? <p className="mt-2 text-xs">{said}</p> : null}
          {trouble ? (
            <p role="alert" className="text-destructive mt-2 text-xs">
              {trouble}
            </p>
          ) : null}
        </PopoverContent>
      </Popover>
      {stopped ? (
        <Button variant="outline" size="sm" className="h-6 px-1.5 text-xs" data-orchestrator-resume onClick={() => void door.resume(project).then(done)}>
          Resume
        </Button>
      ) : (
        <Button variant="destructive" size="sm" className="h-6 px-1.5 text-xs" data-orchestrator-stop onClick={() => void door.stop(project).then(done)}>
          Stop
        </Button>
      )}
      {trouble ? <span className="sr-only">{trouble}</span> : null}
    </div>
  )
}
